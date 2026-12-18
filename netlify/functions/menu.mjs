import { neon } from "@neondatabase/serverless";

const sql = neon(process.env.DATABASE_URL);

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
        SELECT id, name, category, price, description, img_url, available
        FROM menu_items
        ORDER BY id ASC
      `;
      return json(200, { items: rows });
    }

    if (req.method === "POST") {
      if (!isAuthorizedAdmin(req)) return json(401, { error: "No autorizado" });
      const body = await req.json();
      const name = String(body.name || "").trim();
      const category = String(body.category || "").trim();
      const price = Number(body.price);
      const description = String(body.description || "").trim();
      const imgUrl = String(body.img_url || "").trim();

      if (!name || !category || !Number.isFinite(price) || price <= 0) {
        return json(400, { error: "Nombre, categoría y precio válido son obligatorios." });
      }

      const [created] = await sql`
        INSERT INTO menu_items (name, category, price, description, img_url, available)
        VALUES (${name}, ${category}, ${price.toFixed(2)}, ${description}, ${imgUrl}, TRUE)
        RETURNING id, name, category, price, description, img_url, available
      `;
      return json(201, { item: created });
    }

    if (req.method === "PATCH") {
      if (!isAuthorizedAdmin(req)) return json(401, { error: "No autorizado" });
      const body = await req.json();
      const id = Number(body.id);
      if (!id) return json(400, { error: "ID inválido" });

      const [current] = await sql`
        SELECT id, name, category, price, description, img_url, available
        FROM menu_items WHERE id = ${id}
      `;
      if (!current) return json(404, { error: "Plato no encontrado" });

      const name = body.name !== undefined ? String(body.name).trim() : current.name;
      const category = body.category !== undefined ? String(body.category).trim() : current.category;
      const price = body.price !== undefined ? Number(body.price) : Number(current.price);
      const description = body.description !== undefined ? String(body.description).trim() : current.description;
      const imgUrl = body.img_url !== undefined ? String(body.img_url).trim() : current.img_url;
      const available = body.available !== undefined ? Boolean(body.available) : current.available;

      if (!name || !category || !Number.isFinite(price) || price <= 0) {
        return json(400, { error: "Datos de plato inválidos." });
      }

      const [updated] = await sql`
        UPDATE menu_items
        SET name = ${name}, category = ${category}, price = ${price.toFixed(2)},
            description = ${description}, img_url = ${imgUrl}, available = ${available},
            updated_at = NOW()
        WHERE id = ${id}
        RETURNING id, name, category, price, description, img_url, available
      `;
      return json(200, { item: updated });
    }

    if (req.method === "DELETE") {
      if (!isAuthorizedAdmin(req)) return json(401, { error: "No autorizado" });
      const url = new URL(req.url);
      const id = Number(url.searchParams.get("id"));
      if (!id) return json(400, { error: "ID inválido" });
      await sql`DELETE FROM menu_items WHERE id = ${id}`;
      return json(200, { deleted: true, id });
    }

    return json(405, { error: "Método no permitido" });
  } catch (err) {
    console.error("menu error:", err);
    return json(500, { error: "Error interno del servidor" });
  }
};