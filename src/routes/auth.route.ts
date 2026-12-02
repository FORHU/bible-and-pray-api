import express from "express";
import AuthCtrl from "../controllers/auth.controller";
import sessionMiddleware from "../middleware/valid-session.middleware";

const router = express.Router();

router.post("/signup", AuthCtrl.signup);
router.post("/login", AuthCtrl.login);
router.post("/refresh", AuthCtrl.refresh);
router.post("/logout", AuthCtrl.logout);
router.get("/me", sessionMiddleware, AuthCtrl.me);

export default router;
