import pool from "../db.js";

// Kesehatan database card: the cheapest query that still needs a working connection
const pingDatabase = async () => {
  await pool.query("SELECT 1");
};

// Kesehatan "data perlu dicek": content the bot cannot show properly.
// The bot only shows FAQs of a service, so an active FAQ without a service never appears.
// contacts_lid: customers WhatsApp gave no phone number for (stage 5), so nobody can call them.
const findDataChecks = async () => {
  const query = `
  SELECT
    (SELECT count(*)
      FROM services s
      WHERE s.is_active
        AND NOT EXISTS (
          SELECT 1 FROM faqs f WHERE f.service_id = s.id AND f.is_active
        ))::integer AS services_without_faq,
    (SELECT count(*)
      FROM services
      WHERE is_active
        AND (summary IS NULL OR btrim(summary) = ''))::integer AS services_without_summary,
    (SELECT count(*)
      FROM faqs
      WHERE is_active
        AND service_id IS NULL)::integer AS faqs_without_service,
    (SELECT count(*)
      FROM contacts
      WHERE whatsapp_id_kind = 'lid')::integer AS contacts_lid;
  `;
  const result = await pool.query(query);
  return result.rows[0];
};

export { pingDatabase, findDataChecks };
