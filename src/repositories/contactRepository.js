import pool from "../db.js";

// idKind: 'phone', or 'lid' when WhatsApp gave no phone number (whatsappNumber is then the LID).
// Written on every message, so a contact stored before migration 005b gets its kind the next
// time that customer writes.
const upsertContact = async (whatsappNumber, displayName, idKind) => {
  const query = `
  INSERT INTO contacts (whatsapp_number, display_name, whatsapp_id_kind)
  VALUES ($1, $2, $3)
  ON CONFLICT (whatsapp_number)
  DO UPDATE SET display_name = COALESCE(EXCLUDED.display_name, contacts.display_name),
    whatsapp_id_kind = EXCLUDED.whatsapp_id_kind
  RETURNING id, whatsapp_number, display_name, whatsapp_id_kind;
  `;
  const values = [whatsappNumber, displayName, idKind];
  const result = await pool.query(query, values);
  return result.rows[0];
};

export { upsertContact };
