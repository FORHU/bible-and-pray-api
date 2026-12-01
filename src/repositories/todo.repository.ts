import { Prisma } from "@prisma/client";
import { InvalidTodoIdError, isTodoId, TodoNotFoundError, TTodoCreateOptions, TTodoUpdateOptions } from "../models/todo.model";
import { getPrisma } from "../utils/prisma";

const isNotFound = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025";

export default class TodoRepo {
  static table() {
    return getPrisma().todo;
  }

  static async createTask(todo: TTodoCreateOptions) {
    return this.table().create({
      data: {
        title: todo.title,
        description: todo.description,
        ...(todo.status ? { status: todo.status } : {}),
      },
    });
  }

  static async findById(id: string) {
    if (!isTodoId(id)) {
      throw new InvalidTodoIdError();
    }
    return this.table().findUnique({ where: { id } });
  }

  static async update(todo: TTodoUpdateOptions) {
    if (!isTodoId(todo.id)) {
      throw new InvalidTodoIdError();
    }

    try {
      return await this.table().update({
        where: { id: todo.id },
        data: {
          title: todo.title,
          description: todo.description,
          ...(todo.status ? { status: todo.status } : {}),
        },
      });
    } catch (error) {
      if (isNotFound(error)) throw new TodoNotFoundError();
      throw error;
    }
  }

  static async delete(id: string) {
    if (!isTodoId(id)) {
      throw new InvalidTodoIdError();
    }

    try {
      await this.table().delete({ where: { id } });
      return "Successfully deleted todo.";
    } catch (error) {
      if (isNotFound(error)) throw new TodoNotFoundError();
      throw error;
    }
  }
}
