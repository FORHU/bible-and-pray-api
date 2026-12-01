import { expect } from "chai";
import express from "express";
import { describe, it } from "mocha";
import request from "supertest";
import TodoCtrl from "../src/controllers/todo.controller";
import { TodoNotFoundError } from "../src/models/todo.model";
import TodoSvc from "../src/services/todo.service";

const validId = "7d444840-9dc0-11d1-b245-5ffdce74fad2";
const updatedTodo = {
  id: validId,
  title: "Title",
  description: "Description",
  status: "done",
  createdAt: new Date(),
  updatedAt: new Date(),
};

const createApp = () => {
  const app = express();
  app.use(express.json());
  app.put("/todos/:id", TodoCtrl.update);
  app.delete("/todos/:id", TodoCtrl.delete);
  return app;
};

describe("Todo controller", () => {
  it("accepts a supported status update", async () => {
    const originalUpdate = TodoSvc.update;
    let receivedTask: unknown;
    TodoSvc.update = async (task) => {
      receivedTask = task;
      return updatedTodo;
    };

    try {
      const response = await request(createApp()).put(`/todos/${validId}`).send({ title: "Title", description: "Description", status: "done" });

      expect(response.status).to.equal(200);
      expect(receivedTask).to.deep.equal({ id: validId, title: "Title", description: "Description", status: "done" });
    } finally {
      TodoSvc.update = originalUpdate;
    }
  });

  it("returns 400 before calling the service for an invalid UUID", async () => {
    const response = await request(createApp()).put("/todos/not-a-uuid").send({ title: "Title", description: "Description" });

    expect(response.status).to.equal(400);
    expect(response.body.message).to.equal("Invalid todo id.");
  });

  it("returns 404 when an update targets a missing todo", async () => {
    const originalUpdate = TodoSvc.update;
    TodoSvc.update = async () => {
      throw new TodoNotFoundError();
    };

    try {
      const response = await request(createApp()).put(`/todos/${validId}`).send({ title: "Title", description: "Description" });

      expect(response.status).to.equal(404);
      expect(response.body.message).to.equal("Todo not found.");
    } finally {
      TodoSvc.update = originalUpdate;
    }
  });

  it("returns 404 when deleting a missing todo", async () => {
    const originalDelete = TodoSvc.delete;
    TodoSvc.delete = async () => {
      throw new TodoNotFoundError();
    };

    try {
      const response = await request(createApp()).delete(`/todos/${validId}`);

      expect(response.status).to.equal(404);
      expect(response.body.message).to.equal("Todo not found.");
    } finally {
      TodoSvc.delete = originalDelete;
    }
  });
});
