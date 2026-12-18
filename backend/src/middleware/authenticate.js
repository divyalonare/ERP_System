const { getSession } = require("../modules/auth/auth.service");

module.exports = async function authenticate(req, res, next) {
    const session = await getSession(req.get("Authorization"));
    if (!session) {
        return res.status(401).json({ message: "Missing, invalid or expired token." });
    }
    req.user = session.user;
    req.sessionId = session.sessionId;
    next();
};
