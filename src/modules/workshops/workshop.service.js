import prisma from "../../config/prisma.js";
import ApiError from "../../common/error/ApiError.js";
import { workshopErrorCodes } from "./error.js";

const parseTime = (value) => {
  if (typeof value !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) {
    throw new ApiError(400, workshopErrorCodes.invalidTime, "Invalid time format. Use HH:mm");
  }

  return new Date(`1970-01-01T${value}:00.000Z`);
};

const formatTime = (value) => value.toISOString().slice(11, 16);

const parseEventDate = (value) => {
  if (value === undefined) return undefined;

  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const date = new Date(`${value}T00:00:00.000Z`);
    if (!Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value) {
      return date;
    }
  }

  throw new ApiError(400, workshopErrorCodes.validationError, "Invalid event date. Use YYYY-MM-DD");
};

export const validateDateAndTime = (startTime, endTime) => {
  const start = parseTime(startTime);
  const end = parseTime(endTime);

  if (end <= start) {
    throw new ApiError(400, workshopErrorCodes.invalidTimeRange, "End time must be later than start time");
  }

  return { start, end };
};

export const createWorkshop = async (data) => {
  const { title, seatLimit, location, start, end } = data;
  const eventDate = parseEventDate(data.eventDate);

  return prisma.$transaction(async (tx) => {
    const workshop = await tx.workshop.create({
      data: {
        title: title.trim(),
        ...(eventDate !== undefined && { eventDate }),
        startTime: start,
        endTime: end,
        seatLimit,
        location: location.trim(),
      },
    });

    await tx.seat.createMany({
      data: Array.from({ length: seatLimit }, (_, index) => ({
        seatNumber: index + 1,
        workshopId: workshop.id,
      })),
    });

    const createdWorkshop = await tx.workshop.findUnique({
      where: { id: workshop.id },
      include: { _count: { select: { seats: true } } },
    });

    return { ...createdWorkshop, availableSeats: seatLimit };
  });
};

export const getAllWorkshops = async (query = {}) => {
  const page = Number(query.page ?? 1);
  const limit = Number(query.limit ?? 10);

  if (!Number.isInteger(page) || page < 1) {
    throw new ApiError(400, workshopErrorCodes.validationError, "Page must be a positive integer");
  }

  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new ApiError(400, workshopErrorCodes.validationError, "Limit must be between 1 and 100");
  }

  const skip = (page - 1) * limit;
  const [workshops, totalRecords] = await Promise.all([
    prisma.workshop.findMany({
      skip,
      take: limit,
      orderBy: [{ startTime: "asc" }, { id: "asc" }],
      include: { _count: { select: { seats: true } } },
    }),
    prisma.workshop.count(),
  ]);

  const workshopIds = workshops.map((workshop) => workshop.id);
  const availableCounts = workshopIds.length
    ? await prisma.seat.groupBy({
        by: ["workshopId"],
        where: { workshopId: { in: workshopIds }, status: "AVAILABLE" },
        _count: { _all: true },
      })
    : [];
  const availableByWorkshop = new Map(
    availableCounts.map((item) => [item.workshopId, item._count._all]),
  );
  const items = workshops.map((workshop) => ({
    ...workshop,
    availableSeats: availableByWorkshop.get(workshop.id) ?? 0,
  }));
  const totalPages = Math.ceil(totalRecords / limit);

  return {
    items,
    pagination: {
      currentPage: page,
      pageSize: limit,
      totalRecords,
      totalPages,
      hasNextPage: page < totalPages,
      hasPreviousPage: page > 1 && totalPages > 0,
    },
  };
};

export const getWorkshopById = async (id) => {
  if (!id) {
    throw new ApiError(400, workshopErrorCodes.invalidId, "Workshop ID is required");
  }

  const workshop = await prisma.workshop.findUnique({
    where: { id },
    include: { seats: { orderBy: { seatNumber: "asc" } } },
  });

  if (!workshop) {
    throw new ApiError(404, workshopErrorCodes.notFound, "Workshop not found");
  }

  return {
    ...workshop,
    availableSeats: workshop.seats.filter((seat) => seat.status === "AVAILABLE").length,
  };
};

export const updateWorkshop = async (id, data) => {
  if (!id) {
    throw new ApiError(400, workshopErrorCodes.invalidId, "Workshop ID is required");
  }

  const eventDate = parseEventDate(data.eventDate);

  return prisma.$transaction(async (tx) => {
    const lockedWorkshops = await tx.$queryRaw`
      SELECT id FROM workshops WHERE id = ${id}::uuid FOR UPDATE
    `;

    if (lockedWorkshops.length === 0) {
      throw new ApiError(404, workshopErrorCodes.notFound, "Workshop not found");
    }

    const existingWorkshop = await tx.workshop.findUnique({ where: { id } });
    const { title, startTime, endTime, seatLimit, location } = data;

    if (title !== undefined && !title.trim()) {
      throw new ApiError(400, workshopErrorCodes.requiredTitle, "Workshop title cannot be empty");
    }

    if (location !== undefined && !location.trim()) {
      throw new ApiError(400, workshopErrorCodes.requiredLocation, "Workshop location cannot be empty");
    }

    const newSeatLimit = seatLimit ?? existingWorkshop.seatLimit;
    if (!Number.isInteger(newSeatLimit) || newSeatLimit <= 0) {
      throw new ApiError(400, workshopErrorCodes.positiveInteger, "Seat limit must be a positive integer");
    }

    if (newSeatLimit < existingWorkshop.seatLimit) {
      await tx.$queryRaw`
        SELECT id
        FROM seats
        WHERE "workshopId" = ${id}::uuid
          AND "seatNumber" > ${newSeatLimit}
        FOR UPDATE
      `;

      const occupiedSeatsAboveLimit = await tx.seat.count({
        where: {
          workshopId: id,
          seatNumber: { gt: newSeatLimit },
          status: { in: ["RESERVED", "BOOKED"] },
        },
      });

      if (occupiedSeatsAboveLimit > 0) {
        throw new ApiError(
          409,
          workshopErrorCodes.seatLimitExceeded,
          "Seat limit cannot remove seats that are reserved or booked",
        );
      }
    }

    const newStartTime = startTime !== undefined ? startTime : formatTime(existingWorkshop.startTime);
    const newEndTime = endTime !== undefined ? endTime : formatTime(existingWorkshop.endTime);
    const { start, end } = validateDateAndTime(newStartTime, newEndTime);

    if (newSeatLimit > existingWorkshop.seatLimit) {
      await tx.seat.createMany({
        data: Array.from(
          { length: newSeatLimit - existingWorkshop.seatLimit },
          (_, index) => ({
            workshopId: id,
            seatNumber: existingWorkshop.seatLimit + index + 1,
          }),
        ),
      });
    } else if (newSeatLimit < existingWorkshop.seatLimit) {
      await tx.seat.deleteMany({
        where: {
          workshopId: id,
          seatNumber: { gt: newSeatLimit },
          status: "AVAILABLE",
        },
      });
    }

    await tx.workshop.update({
      where: { id },
      data: {
        ...(title !== undefined && { title: title.trim() }),
        ...(eventDate !== undefined && { eventDate }),
        startTime: start,
        endTime: end,
        seatLimit: newSeatLimit,
        ...(location !== undefined && { location: location.trim() }),
      },
    });

    const updatedWorkshop = await tx.workshop.findUnique({
      where: { id },
      include: { _count: { select: { seats: true } } },
    });
    const availableSeats = await tx.seat.count({
      where: { workshopId: id, status: "AVAILABLE" },
    });

    return { ...updatedWorkshop, availableSeats };
  });
};

export const deleteWorkshop = async (id) => {
  if (!id) {
    throw new ApiError(400, workshopErrorCodes.invalidId, "Workshop ID is required");
  }

  const workshop = await prisma.workshop.findUnique({
    where: { id },
    include: { _count: { select: { bookings: true } } },
  });

  if (!workshop) {
    throw new ApiError(404, workshopErrorCodes.notFound, "Workshop not found");
  }

  if (workshop._count.bookings > 0) {
    throw new ApiError(409, workshopErrorCodes.hasBookings, "Cannot delete this workshop because bookings already exist");
  }

  return prisma.workshop.delete({ where: { id } });
};
