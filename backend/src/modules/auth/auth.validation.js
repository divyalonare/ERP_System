function validateLogin(req, res, next) {
    const { email, password } = req.body || {};
    if (typeof email !== "string" || email.trim().length > 255 ||
        !/^[^@\s]+@[^@\s]+$/.test(email.trim()) || email.includes("\0")) {
        return res.status(400).json({ message: "Enter a valid email address." });
    }
    if (typeof password !== "string" || !password || Buffer.byteLength(password) > 72) {
        return res.status(400).json({ message: "Enter a password of up to 72 bytes." });
    }
    req.credentials = { email: email.trim(), password };
    next();
}

module.exports = { validateLogin };
