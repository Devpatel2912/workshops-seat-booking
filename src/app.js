
import express from "express";
import cors from "cors";
import { toNodeHandler } from "better-auth/node";

import errorHandler from "./middleware/error.middleware.js";
import { auth } from "./auth/auth.js";
import workshopRoutes from "./modules/workshops/workshop.routes.js";
import requestId from "./middleware/requestId.js";
import bookingRoutes from "./modules/booking/booking.routes.js";
import usersRoutes from "./modules/users/users.routes.js";

const app = express();

app.use(
  cors({
    origin: "http://localhost:5173",
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  })
);

app.use(requestId);

app.all("/api/auth/*splat", toNodeHandler(auth));

app.use(express.json());

app.get("/health", (req, res) => {
  res.status(200).json({
    success: true,
    message: "Workshop Booking API is running",
  });
});

app.use("/api/v1/workshop", workshopRoutes);
app.use("/api/v1/booking", bookingRoutes);
app.use("/api/v1/users", usersRoutes);

app.use(errorHandler);

export default app;
