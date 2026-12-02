import express from "express";
import authRouter from "./auth.route";
import todoRouter from "./todo.route";
import { createBibleRouter } from "./bible.route";
import bibleDocs from "./bible-docs.route";

const router = express.Router();

router.get("/v1", (_, res) => {
  res.json({
    message: "Welcome to my API",
  });
});

router.use("/v1/auth", authRouter);
router.use("/v1/todos", todoRouter);
router.use("/v1/bible", createBibleRouter());
router.use(bibleDocs);

export default router;
