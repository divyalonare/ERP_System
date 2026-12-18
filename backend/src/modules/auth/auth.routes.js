const router = require("express").Router();
const controller = require("./auth.controller");
const { validateLogin } = require("./auth.validation");
const authenticate = require("../../middleware/authenticate");

router.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
});
router.post("/login", validateLogin, controller.login);
router.get("/me", authenticate, controller.me);
router.post("/logout", authenticate, controller.logout);

module.exports = router;
