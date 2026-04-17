import { Router, type Request, type Response } from "express";
import {
  broadcastUserRegistered,
  disconnectUserOnLogout,
} from "../chat/presence";
import { findPublicUserById, isHacker } from "../chat/chat.service";
import {
  AuthError,
  getEncryptedContactBook,
  loginUser,
  registerUser,
  setEncryptedContactBook,
} from "./auth.service";
import { type AuthRequestBody, type UserRole } from "../../utils/types";

const authRouter = Router();

authRouter.post("/register", async (request: Request, response: Response) => {
  try {
    const { username, password, role, publicKey } = request.body as AuthRequestBody;

    if (!username || !password || !role) {
      response.status(400).json({
        message: "username, password, and role are required",
      });
      return;
    }

    if (typeof publicKey !== "string" || publicKey.trim() === "") {
      response.status(400).json({
        message: "publicKey is required (X25519 raw 32 bytes, base64)",
      });
      return;
    }

    if (role !== "user" && role !== "hacker") {
      response.status(400).json({
        message: "role must be either 'user' or 'hacker'",
      });
      return;
    }

    const user = await registerUser(
      username,
      password,
      role as UserRole,
      publicKey,
    );
    await broadcastUserRegistered(user);
    response.status(201).json({
      message: "register success",
      user,
    });
  } catch (error) {
    if (error instanceof AuthError) {
      response.status(error.statusCode).json({ message: error.message });
      return;
    }

    response.status(500).json({ message: "internal server error" });
  }
});

authRouter.post("/login", async (request: Request, response: Response) => {
  try {
    const { username, password } = request.body as AuthRequestBody;

    if (!username || !password) {
      response.status(400).json({
        message: "username and password are required",
      });
      return;
    }

    const user = await loginUser(username, password);
    response.status(200).json({
      message: "login success",
      user,
    });
  } catch (error) {
    if (error instanceof AuthError) {
      response.status(error.statusCode).json({ message: error.message });
      return;
    }

    response.status(500).json({ message: "internal server error" });
  }
});

authRouter.get("/contact-book", async (request: Request, response: Response) => {
  try {
    const userId =
      typeof request.query.userId === "string" ? request.query.userId.trim() : "";
    if (!userId) {
      response.status(400).json({ message: "userId query parameter is required" });
      return;
    }
    const user = await findPublicUserById(userId);
    if (!user) {
      response.status(404).json({ message: "user not found" });
      return;
    }
    if (await isHacker(userId)) {
      response.status(403).json({
        message: "Akun hacker tidak mengakses buku kontak terenkripsi",
      });
      return;
    }
    const encryptedContactBook = await getEncryptedContactBook(userId);
    response.json({ encryptedContactBook });
  } catch {
    response.status(500).json({ message: "internal server error" });
  }
});

authRouter.put("/contact-book", async (request: Request, response: Response) => {
  try {
    const { userId, encryptedContactBook } = request.body as {
      userId?: string;
      encryptedContactBook?: string | null;
    };
    if (!userId || typeof userId !== "string" || userId.trim() === "") {
      response.status(400).json({ message: "userId is required" });
      return;
    }
    if (
      encryptedContactBook !== null &&
      encryptedContactBook !== undefined &&
      typeof encryptedContactBook !== "string"
    ) {
      response.status(400).json({ message: "encryptedContactBook must be string or null" });
      return;
    }
    const owner = await findPublicUserById(userId.trim());
    if (!owner) {
      response.status(404).json({ message: "user not found" });
      return;
    }
    if (await isHacker(userId.trim())) {
      response.status(403).json({
        message: "Akun hacker tidak menyimpan buku kontak",
      });
      return;
    }
    await setEncryptedContactBook(
      userId.trim(),
      encryptedContactBook === undefined ? null : encryptedContactBook,
    );
    response.json({ message: "ok" });
  } catch (error) {
    if (error instanceof AuthError) {
      response.status(error.statusCode).json({ message: error.message });
      return;
    }
    response.status(500).json({ message: "internal server error" });
  }
});

authRouter.post("/logout", async (request: Request, response: Response) => {
  try {
    const { userId } = request.body as { userId?: string };
    if (!userId || typeof userId !== "string" || userId.trim() === "") {
      response.status(400).json({ message: "userId is required" });
      return;
    }

    const id = userId.trim();
    const user = await findPublicUserById(id);
    if (!user) {
      response.status(404).json({ message: "user not found" });
      return;
    }

    const disconnected = disconnectUserOnLogout(id);
    response.status(200).json({
      message: "logout success",
      disconnected,
    });
  } catch {
    response.status(500).json({ message: "internal server error" });
  }
});

export default authRouter;
