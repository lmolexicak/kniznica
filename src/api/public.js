import { json } from '../utils/normalize.js';

/**
 * Prísny whitelist verejných polí — bez cien, polôh, zdrojov,
 * požičaných osôb ani súkromných poznámok.
 */
export async function handlePublicShowcase(env) {
  const [vechslRes, wishlistRes] = await Promise.all([
    env.DB.prepare(
      `SELECT
        c.id AS copy_id,
        w.title,
        w.original_title,
        w.author,
        s.name AS series_name,
        w.series_label,
        c.edition_label,
        c.language,
        c.binding,
        c.condition,
        c.public_note,
        COALESCE(c.cover_r2_key, w.cover_r2_key) AS cover_r2_key
      FROM copies c
      JOIN works w ON w.id = c.work_id
      LEFT JOIN series s ON s.id = w.series_id
      WHERE c.status = 'vechsl' AND c.is_public_vechsl = 1
      ORDER BY w.title ASC`
    ).all(),
    env.DB.prepare(
      `SELECT
        c.id AS copy_id,
        c.status,
        w.title,
        w.original_title,
        w.author,
        s.name AS series_name,
        w.series_label,
        c.edition_label,
        c.language,
        c.binding,
        c.public_note,
        COALESCE(c.cover_r2_key, w.cover_r2_key) AS cover_r2_key
      FROM copies c
      JOIN works w ON w.id = c.work_id
      LEFT JOIN series s ON s.id = w.series_id
      WHERE c.status IN ('wishlist', 'upgrade') AND c.is_public_wishlist = 1
      ORDER BY w.title ASC`
    ).all(),
  ]);

  return json(
    {
      vechsl: vechslRes.results || [],
      wishlist: wishlistRes.results || [],
    },
    200,
    { 'cache-control': 'public, max-age=60' }
  );
}
