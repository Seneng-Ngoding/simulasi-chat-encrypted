import authRouter from "./routes/auth/auth.routes";
import { createChatRouter } from "./routes/chat/chat.routes";
import { setPresenceChatHub } from "./routes/chat/presence";
import { attachChatWebSocket } from "./routes/chat/chat.ws";
import express, { type Request, type Response } from "express";
import { createServer } from "node:http";
import path from "node:path";

const app = express();
const PORT = Number(process.env.PORT) || 3001;

const allowedOrigins = new Set([
  "http://localhost:3000",
  "http://127.0.0.1:3000",
]);

app.use((request, response, next) => {
  const origin = request.headers.origin;
  if (origin && allowedOrigins.has(origin)) {
    response.setHeader("Access-Control-Allow-Origin", origin);
  }
  response.setHeader(
    "Access-Control-Allow-Methods",
    "GET, POST, PUT, OPTIONS",
  );
  response.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (request.method === "OPTIONS") {
    response.sendStatus(204);
    return;
  }
  next();
});

app.use(express.json());
app.use(
  "/uploads",
  express.static(path.join(process.cwd(), "public", "uploads")),
);
app.use("/auth", authRouter);

const server = createServer(app);
const chatHub = attachChatWebSocket(server);
setPresenceChatHub(chatHub);
app.use("/chat", createChatRouter(chatHub));

app.get("/", (_request: Request, response: Response) => {
  response.json({ message: "Auth service is running" });
});

server.listen(PORT, () => {
  console.log(`Backend running on http://localhost:${PORT}`);
  console.log(`WebSocket chat: ws://localhost:${PORT}/chat?userId=<user-uuid>`);
});
