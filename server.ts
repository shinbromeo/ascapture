import express from "express";
import { createServer as createViteServer } from "vite";
import db from "./src/db.ts";
import { format, addDays } from "date-fns";

async function startServer() {
  const app = express();
  const PORT = process.env.PORT ? parseInt(process.env.PORT) : 3000;

  app.use(express.json());

  // API Routes
  app.get("/api/bookings", (req, res) => {
    const bookings = db.prepare("SELECT * FROM bookings ORDER BY booking_date DESC").all();
    res.json(bookings);
  });

  app.get("/api/unavailable-dates", (req, res) => {
    const { cameraId } = req.query;
    const dates = db.prepare("SELECT date FROM unavailable_dates").all();

    let bookingsQuery = "SELECT booking_date, return_date FROM bookings";
    let params = [];
    if (cameraId) {
      bookingsQuery += " WHERE camera_id = ?";
      params.push(cameraId);
    }
    const bookings = db.prepare(bookingsQuery).all(...params);

    const allUnavailable = new Set(dates.map(d => d.date));

    bookings.forEach(b => {
      let current = new Date(b.booking_date);
      const end = new Date(b.return_date);
      // A date is unavailable if it's between booking_date (inclusive) and return_date (exclusive)
      while (current < end) {
        allUnavailable.add(format(current, "yyyy-MM-dd"));
        current.setDate(current.getDate() + 1);
      }
    });

    res.json(Array.from(allUnavailable));
  });

  app.post("/api/bookings", (req, res) => {
    const { cameraId, renterName, bookingDate, returnDate } = req.body;

    if (!cameraId || !renterName || !bookingDate || !returnDate) {
      return res.status(400).json({ error: "Missing required fields" });
    }

    // Check if any date in the range is already booked for this camera
    // Overlap logic: (start1 < end2) AND (end1 > start2)
    // This allows same-day return (8AM) and pickup (10AM)
    const existing = db.prepare(`
      SELECT id FROM bookings 
      WHERE camera_id = ? 
      AND (booking_date < ? AND return_date > ?)
    `).get(cameraId, returnDate, bookingDate);

    if (existing) {
      return res.status(400).json({ error: "Selected dates overlap with an existing booking" });
    }

    try {
      const info = db.prepare(
        "INSERT INTO bookings (camera_id, renter_name, booking_date, return_date) VALUES (?, ?, ?, ?)"
      ).run(cameraId, renterName, bookingDate, returnDate);

      res.json({ id: info.lastInsertRowid, returnDate });
    } catch (error) {
      res.status(500).json({ error: "Failed to create booking" });
    }
  });

  app.post("/api/admin/unavailable-dates", (req, res) => {
    const { date, reason } = req.body;
    try {
      db.prepare("INSERT INTO unavailable_dates (date, reason) VALUES (?, ?)").run(date, reason);
      res.json({ success: true });
    } catch (error) {
      res.status(400).json({ error: "Date already unavailable or invalid" });
    }
  });

  app.delete("/api/admin/unavailable-dates/:date", (req, res) => {
    const { date } = req.params;
    db.prepare("DELETE FROM unavailable_dates WHERE date = ?").run(date);
    res.json({ success: true });
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static("dist"));
    app.get("*", (req, res) => {
      res.sendFile("dist/index.html", { root: "." });
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
