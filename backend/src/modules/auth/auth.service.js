const { randomUUID } = require("node:crypto");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const repository = require("./auth.repository");

const secret = process.env.JWT_SECRET;
const expiresIn = process.env.JWT_EXPIRES_IN || "1h";
if (!secret) throw new Error("Set JWT_SECRET in backend/.env");

// Keep password comparison work similar for unknown and disabled accounts.
const dummyHash = bcrypt.hashSync(randomUUID(), 12);

function publicUser(account) {
    const { id, full_name, email, roles, permissions } = account;
    return { id, full_name, email, roles, permissions };
}

async function login({ email, password }) {
    const account = await repository.findUserByEmail(email);
    const hash = account?.is_active ? account.password_hash : dummyHash;
    const matches = await bcrypt.compare(password, hash);
    if (!account?.is_active || !matches) return null;

    const sessionId = randomUUID();
    const token = jwt.sign({}, secret, {
        algorithm: "HS256", subject: String(account.id), jwtid: sessionId, expiresIn
    });
    const { exp } = jwt.decode(token);
    if (!await repository.startSession(account.id, sessionId, exp)) return null;
    return { token, user: publicUser(account) };
}

async function getSession(header) {
    const match = /^Bearer (\S+)$/i.exec(header || "");
    if (!match) return null;
    let claims;
    try {
        claims = jwt.verify(match[1], secret, { algorithms: ["HS256"] });
    } catch (error) {
        if (error instanceof jwt.JsonWebTokenError) return null;
        throw error;
    }
    if (!claims.sub || !claims.jti || !claims.exp) return null;
    const account = await repository.findSessionUser(claims.sub, claims.jti);
    return account ? { user: publicUser(account), sessionId: claims.jti } : null;
}

module.exports = { login, getSession, logout: repository.endSession };
