import prisma from "../../config/prisma.js";
import ApiError from "../../common/error/ApiError.js";
import { bookingError } from "./booking.error.js";

const TRANSACTION_OPTIONS = {
  maxWait: 15000,
  timeout: 20000,
};

export const createBooking = async ({ name, email, phone, totalSeats, workshopId }) => {
  if (!Number.isInteger(totalSeats) || totalSeats < 1) {
    throw new ApiError(400, "validation_error", "Seat quantity must be a positive integer");
  }

  return prisma.$transaction(async (tx) => {
    const workshop = await tx.workshop.findUnique({
      where: {
        id: workshopId,
      },
      select: {
        id: true,
      },
    });

    if (!workshop) {
      throw new ApiError(404, bookingError.workshopNotFound, "Workshop not found");
    }

    await tx.$queryRaw`
        SELECT id
        FROM "user"
        WHERE email = ${email}
        FOR UPDATE
      `;

    const existingBooking = await tx.booking.findFirst({
      where: {
        email,
        workshopId,
        status: {
          in: ["PENDING", "CONFIRMED"],
        },
      },
      select: {
        id: true,
      },
    });

    if (existingBooking) {
      throw new ApiError(
        409,
        bookingError.bookingAlreadyExists,
        "Booking already exists for this workshop",
      );
    }

    const availableSeats = await tx.$queryRaw`
        SELECT id, "seatNumber"
        FROM seats
        WHERE "workshopId" = ${workshopId}::uuid
          AND status = 'AVAILABLE'::"SeatStatus"
        ORDER BY "seatNumber" ASC
        LIMIT ${totalSeats}
        FOR UPDATE SKIP LOCKED
      `;

    if (availableSeats.length < totalSeats) {
      throw new ApiError(409, bookingError.noSeatsAvailable, "Not enough seats available");
    }

    const booking = await tx.booking.create({
      data: {
        name,
        email,
        phone,
        totalSeats,
        workshopId,
        status: "CONFIRMED",
        expiresAt: null,
      },
    });

    const seatIds = availableSeats.map((seat) => seat.id);

    const booked = await tx.seat.updateMany({
      where: {
        id: {
          in: seatIds,
        },
        status: "AVAILABLE",
      },
      data: {
        status: "BOOKED",
        bookingId: booking.id,
      },
    });

    if (booked.count !== totalSeats) {
      throw new ApiError(409, bookingError.noSeatsAvailable, "Unable to book the requested seats");
    }

    return tx.booking.findUnique({
      where: {
        id: booking.id,
      },
      include: {
        workshop: true,
        seats: {
          orderBy: {
            seatNumber: "asc",
          },
        },
      },
    });
  }, TRANSACTION_OPTIONS);
};

export const getAllBookings = async (email, isOrganizer = false) => {
  return prisma.booking.findMany({
    where: isOrganizer
      ? {}
      : {
          email,
        },
    include: {
      workshop: true,
      seats: {
        orderBy: {
          seatNumber: "asc",
        },
      },
    },
    orderBy: {
      createdAt: "desc",
    },
  });
};

export const getBookingById = async (bookingId, email, isOrganizer = false) => {
  const booking = await prisma.booking.findUnique({
    where: {
      id: bookingId,
    },
    include: {
      workshop: true,
      seats: {
        orderBy: {
          seatNumber: "asc",
        },
      },
    },
  });

  if (!booking) {
    throw new ApiError(404, bookingError.bookingNotFound, "Booking not found");
  }

  if (!isOrganizer && booking.email !== email) {
    throw new ApiError(403, "access_denied", "You cannot access this booking");
  }

  return booking;
};
