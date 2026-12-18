
import { neon } from "@neondatabase/serverless";

const sql = neon(process.env.DATABASE_URL);
const ALLOWED_DELIVERY = ["Para llevar / Recojo", "Delivery", "Consumo en local"];
const ALLOWED_STATUS = ["Pendiente", "En preparación", "Entregado", "Cancelado"];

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
      if (!isAuthorizedAdmin(req)) return json(401, { error: "No autorizado" });
      const rows = await sql`
        SELECT
          o.id, o.code, o.customer_name, o.phone, o.delivery_type, o.address,
          o.total, o.status, o.created_at,
          COALESCE(
            string_agg(
              oi.qty || 'x ' || oi.item_name || CASE WHEN oi.note <> '' THEN ' (' || oi.note || ')' ELSE '' END,
              ', ' ORDER BY oi.id
            ),
            ''
          ) AS items_summary
        FROM orders o
        LEFT JOIN order_items oi ON oi.order_id = o.id
        GROUP BY o.id
        ORDER BY o.created_at DESC
        LIMIT 100
      `;
      return json(200, { orders: rows });
    }

    if (req.method === "POST") {
      const body = await req.json();
      const customerName = String(body.customerName || "").trim();
      const phone = String(body.phone || "").trim();
      const deliveryType = ALLOWED_DELIVERY.includes(body.deliveryType)
        ? body.deliveryType
        : "Para llevar / Recojo";
      const address = String(body.address || "").trim();
      const items = Array.isArray(body.items) ? body.items : [];

      if (!customerName || !phone || items.length === 0) {
        return json(400, { error: "Completa nombre, teléfono y al menos un platillo." });
      }

      const ids = items.map(i => Number(i.id)).filter(Number.isInteger);
      const dbMenu = await sql`
        SELECT id, name, price, available
        FROM menu_items
        WHERE id = ANY(${ids})
      `;
      const menuMap = new Map(dbMenu.map(m => [Number(m.id), m]));

      let total = 0;
      const normalizedItems = [];

      for (const raw of items) {
        const menuId = Number(raw.id);
        const qty = Math.max(1, Math.min(50, parseInt(raw.qty, 10) || 0));
        const dbItem = menuMap.get(menuId);

        if (!dbItem || !dbItem.available || qty <= 0) {
          return json(400, { error: `Platillo no disponible (ID ${menuId}).` });
        }

        const unitPrice = Number(dbItem.price);
        total += unitPrice * qty;
        normalizedItems.push({
          menuItemId: menuId,
          name: dbItem.name,
          qty,
          unitPrice,
          note: String(raw.note || "").trim().slice(0, 200)
        });
      }

      const code = `AYL-${Date.now().toString(36).toUpperCase()}`;
      const [order] = await sql`
        INSERT INTO orders (code, customer_name, phone, delivery_type, address, total, status)
        VALUES (${code}, ${customerName}, ${phone}, ${deliveryType}, ${address}, ${total.toFixed(2)}, 'Pendiente')
        RETURNING id, code, total, status, created_at
      `;

      for (const item of normalizedItems) {
        await sql`
          INSERT INTO order_items (order_id, menu_item_id, item_name, qty, unit_price, note)
          VALUES (${order.id}, ${item.menuItemId}, ${item.name}, ${item.qty}, ${item.unitPrice.toFixed(2)}, ${item.note})
        `;
      }

      return json(201, {
        order: {
          ...order,
          customer_name: customerName,
          phone,
          delivery_type: deliveryType,
          address,
          items_summary: normalizedItems
            .map(i => `${i.qty}x ${i.name}${i.note ? ` (${i.note})` : ""}`)
            .join(", ")
        }
      });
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
        UPDATE orders SET status = ${status} WHERE id = ${id} RETURNING id, status
      `;
      if (!updated) return json(404, { error: "Pedido no encontrado" });
      return json(200, { order: updated });
    }

    return json(405, { error: "Método no permitido" });
  } catch (err) {
    console.error("orders error:", err);
    return json(500, { error: "Error interno del servidor" });
  }
};