import { Router } from "express";
import { ValidationError } from "../../common/error/ApiError.js";
import prisma from "../../config/prisma.js";
import { allowRoles, authenticate } from "../../middleware/role.middleware.js";
import asyncHandler from "../../utils/asyncHandler.js";
import { successResponse } from "../../utils/response.js";

const router = Router();

router.get("/", authenticate, allowRoles("organizer"), asyncHandler(async (req, res) => {
  const page = Number(req.query.page ?? 1);
  const limit = Number(req.query.limit ?? 20);
  const search = req.query.search ?? "";

  if (!Number.isSafeInteger(page) || page < 1 ||
      !Number.isInteger(limit) || limit < 1 || limit > 100 ||
      (page - 1) * limit > 2147483647 || typeof search !== "string") {
    throw new ValidationError("Invalid users pagination or search.");
  }

  const name = search.trim();
  const where = {
    role: "user",
    ...(name && { name: { contains: name, mode: "insensitive" } }),
  };

  const [items, totalRecords] = await prisma.$transaction([
    prisma.user.findMany({
      where,
      select: { id: true, name: true, createdAt: true },
      orderBy: [{ name: "asc" }, { id: "asc" }],
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.user.count({ where }),
  ]);
  const totalPages = Math.ceil(totalRecords / limit);

  return successResponse(res, "Users fetched successfully", {
    items,
    pagination: { totalRecords, totalPages, hasNextPage: page < totalPages },
  });
}));

export default router;
