import { Server } from "socket.io";

/** Matches `/organizations-owner-<uuid>` (was a 24-char Mongo ObjectId hex string). */
const OWNER_NAMESPACE = /^\/organizations-owner-[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

export default (io: Server) => {
  const namespace = io.of(OWNER_NAMESPACE);

  namespace.on("connection", (socket) => {
    console.log("Client connected to /organization namespace");

    socket.on("disconnect", () => {
      console.log("Client disconnected from /organization namespace");
    });
  });
};
