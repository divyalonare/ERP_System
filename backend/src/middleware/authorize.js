module.exports = function authorize(...allowed) {
    return (req, res, next) => {
        if (!allowed.some(permission => req.user.permissions.includes(permission))) {
            return res.status(403).json({ message: "You don’t have access to this information." });
        }
        next();
    };
};
