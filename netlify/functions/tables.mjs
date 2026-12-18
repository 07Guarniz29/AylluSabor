import { neon } from "@neondatabase/serverless";

const sql = neon(process.env.DATABASE_URL);
const ALLOWED_STATUS = ["free", "occupied", "maintenance"];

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
    if (req.method === "GET") {
      const rows = await sql`
        SELECT id, name, zone, seats, status
        FROM restaurant_tables
        ORDER BY id ASC
      `;
      return json(200, { tables: rows });
    }

    if (req.method === "PATCH") {
      if (!isAuthorizedAdmin(req)) return json(401, { error: "No autorizado" });
      const body = await req.json();
      const id = Number(body.id);
      const status = body.status;
      if (!id || !ALLOWED_STATUS.includes(status)) {
        return json(400, { error: "Estado de mesa inválido." });
      }
      const [updated] = await sql`
        UPDATE restaurant_tables SET status = ${status} WHERE id = ${id}
        RETURNING id, name, zone, seats, status
      `;
      if (!updated) return json(404, { error: "Mesa no encontrada" });
      return json(200, { table: updated });
    }

    return json(405, { error: "Método no permitido" });
  } catch (err) {
    console.error("tables error:", err);
    return json(500, { error: "Error interno del servidor" });
  }
};