import { neon } from "@neondatabase/serverless";

const sql = neon(process.env.DATABASE_URL);
const ALLOWED_STATUS = ["Confirmada", "Completada", "Cancelada"];

function json(statusCode, payload) {
  return new Response(JSON.stringify(payload), {
    status: statusCode,
    headers: { "Content-Type": "application/json" }
  });
}

function isAuthorizedAdmin(req) {
  const secret = process.env.ADMIN_API_KEY;
  if (!secret) return false;
  return req.headers.get("x-admin-key") === secret;
}

export default async (req) => {
  try {
    const url = new URL(req.url);

    if (req.method === "GET") {
      const date = url.searchParams.get("date");
      const time = url.searchParams.get("time");

      if (date && time && url.searchParams.get("availability") === "1") {
        const startIso = `${date}T${time}:00-05:00`;
        const busy = await sql`
          SELECT DISTINCT table_id
          FROM reservations
          WHERE status <> 'Cancelada'
            AND tstzrange(reserved_for, reserved_until, '[)') &&
                tstzrange(${startIso}::timestamptz, (${startIso}::timestamptz + interval '90 minutes'), '[)')
        `;
        return json(200, { busyTableIds: busy.map(r => Number(r.table_id)) });
      }

      if (!isAuthorizedAdmin(req)) return json(401, { error: "No autorizado" });

      const rows = await sql`
        SELECT
          r.id, r.code, r.table_id, t.name AS table_name,
          r.customer_name, r.phone, r.reserved_for, r.reserved_until,
          r.guests, r.notes, r.status, r.created_at
        FROM reservations r
        JOIN restaurant_tables t ON t.id = r.table_id
        ORDER BY r.reserved_for DESC
        LIMIT 100
      `;
      return json(200, { reservations: rows });
    }

    if (req.method === "POST") {
      const body = await req.json();
      const tableId = Number(body.tableId);
      const customerName = String(body.customerName || "").trim();
      const phone = String(body.phone || "").trim();
      const date = String(body.date || "").trim();
      const time = String(body.time || "").trim();
      const guests = Math.max(1, Math.min(20, parseInt(body.guests, 10) || 2));
      const notes = String(body.notes || "").trim().slice(0, 300);

      if (!tableId || !customerName || !phone || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) {
        return json(400, { error: "Completa mesa, nombre, teléfono, fecha y hora." });
      }

      const [table] = await sql`
        SELECT id, name, status FROM restaurant_tables WHERE id = ${tableId}
      `;
      if (!table) return json(404, { error: "Mesa no encontrada." });
      if (table.status !== "free") {
        return json(409, { error: `${table.name} no está disponible en este momento.` });
      }

      const startIso = `${date}T${time}:00-05:00`;
      const code = `RES-${Date.now().toString(36).toUpperCase()}`;

      try {
        const [created] = await sql`
          INSERT INTO reservations (
            code, table_id, customer_name, phone,
            reserved_for, reserved_until, guests, notes, status
          )
          VALUES (
            ${code}, ${tableId}, ${customerName}, ${phone},
            ${startIso}::timestamptz,
            (${startIso}::timestamptz + interval '90 minutes'),
            ${guests}, ${notes}, 'Confirmada'
          )
          RETURNING id, code, table_id, customer_name, phone, reserved_for, reserved_until, guests, notes, status
        `;
        return json(201, { reservation: { ...created, table_name: table.name } });
      } catch (dbErr) {
        if (dbErr?.code === "23P01") {
          return json(409, { error: `${table.name} ya está reservada en esa franja horaria.` });
        }
        throw dbErr;
      }
    }

    if (req.method === "PATCH") {
      if (!isAuthorizedAdmin(req)) return json(401, { error: "No autorizado" });
      const body = await req.json();
      const id = Number(body.id);
      const status = body.status;
      if (!id || !ALLOWED_STATUS.includes(status)) {
        return json(400, { error: "Datos inválidos" });
      }
      const [updated] = await sql`
        UPDATE reservations SET status = ${status} WHERE id = ${id} RETURNING id, status
      `;
      if (!updated) return json(404, { error: "Reserva no encontrada" });
      return json(200, { reservation: updated });
    }

    return json(405, { error: "Método no permitido" });
  } catch (err) {
    console.error("reservations error:", err);
    return json(500, { error: "Error interno del servidor" });
  }
};