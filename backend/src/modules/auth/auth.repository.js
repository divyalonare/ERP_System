const pool = require("../../config/db");

async function findAccount(email, userId, sessionId) {
    const query = `
        SELECT
            u.id,
            u.full_name,
            u.email,
            u.password_hash,
            u.is_active,

            COALESCE(
                ARRAY_AGG(DISTINCT r.name)
                FILTER (WHERE r.id IS NOT NULL),
                '{}'
            ) AS roles,

            COALESCE(
                ARRAY_AGG(DISTINCT p.code)
                FILTER (WHERE p.id IS NOT NULL),
                '{}'
            ) AS permissions

        FROM users u

        LEFT JOIN user_roles ur
            ON u.id = ur.user_id

        LEFT JOIN roles r
            ON ur.role_id = r.id

        LEFT JOIN role_permissions rp
            ON r.id = rp.role_id

        LEFT JOIN permissions p
            ON rp.permission_id = p.id

        WHERE ($1::text IS NOT NULL AND LOWER(u.email) = LOWER($1))
           OR (u.id = $2 AND u.is_active AND EXISTS (
               SELECT 1 FROM auth_sessions s
               WHERE s.user_id = u.id AND s.id = $3 AND s.expires_at > now()
           ))

        GROUP BY u.id
    `;

    const result = await pool.query(query, [email, userId, sessionId]);

    return result.rows[0] || null;
}

function findUserByEmail(email) {
    return findAccount(email, null, null);
}

function findSessionUser(userId, sessionId) {
    return findAccount(null, userId, sessionId);
}

// Each statement changes the session and records the event atomically.
async function startSession(userId, sessionId, expiresAt) {
    const result = await pool.query(`
        WITH started AS (
            INSERT INTO auth_sessions(id, user_id, expires_at)
            SELECT $1, id, to_timestamp($3) FROM users WHERE id=$2 AND is_active
            RETURNING user_id
        )
        INSERT INTO activity_logs(user_id, action)
        SELECT user_id, 'auth.login' FROM started
    `, [sessionId, userId, expiresAt]);
    return result.rowCount === 1;
}

async function endSession(userId, sessionId) {
    const result = await pool.query(`
        WITH ended AS (
            DELETE FROM auth_sessions WHERE id=$1 AND user_id=$2
            RETURNING user_id
        )
        INSERT INTO activity_logs(user_id, action)
        SELECT user_id, 'auth.logout' FROM ended
    `, [sessionId, userId]);
    return result.rowCount === 1;
}

module.exports = { findUserByEmail, findSessionUser, startSession, endSession };
