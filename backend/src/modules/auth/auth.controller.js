const auth = require("./auth.service");

async function login(req, res) {
    const result = await auth.login(req.credentials);
    if (!result) return res.status(401).json({ message: "Invalid email or password." });
    res.json(result);
}

function me(req, res) {
    res.json({ user: req.user });
}

async function logout(req, res) {
    const ended = await auth.logout(req.user.id, req.sessionId);
    if (!ended) return res.status(401).json({ message: "Session already ended." });
    res.json({ message: "Logged out successfully." });
}

module.exports = { login, me, logout };
