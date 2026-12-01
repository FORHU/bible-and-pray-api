import { Request, Response } from "express";
import Joi from "joi";
import { InvalidTodoIdError, isTodoId, TodoNotFoundError } from "../models/todo.model";
import TodoSvc from "../services/todo.service";

export default class TodoCtrl {
  static async createTask(req: Request, res: Response) {
    const { title, description } = req.body;

    const schema = Joi.object({
      title: Joi.string().required(),
      description: Joi.string().required(),
    });

    const { error } = schema.validate({ title, description });
    if (error) {
      return res.status(400).json({ message: error.message });
    }

    try {
      const result = await TodoSvc.createTask({ title, description });
      return res.json({ message: result });
    } catch (error) {
      return res.status(500).json({ message: error });
    }
  }

  static async update(req: Request, res: Response) {
    const { title, description, status } = req.body;
    const id = req.params.id as string;

    if (!isTodoId(id)) {
      return res.status(400).json({ message: "Invalid todo id." });
    }

    const schema = Joi.object({
      title: Joi.string().required(),
      description: Joi.string().required(),
      status: Joi.string().optional(),
    });

    const { error } = schema.validate({ title, description, status });
    if (error) {
      return res.status(400).json({ message: error.message });
    }

    try {
      const result = await TodoSvc.update({ id, title, description, status });
      return res.json({ message: result });
    } catch (error) {
      if (error instanceof InvalidTodoIdError) {
        return res.status(400).json({ message: error.message });
      }
      if (error instanceof TodoNotFoundError) {
        return res.status(404).json({ message: error.message });
      }
      return res.status(500).json({ message: error });
    }
  }

  static async delete(req: Request, res: Response) {
    const id = req.params.id as string;

    if (!isTodoId(id)) {
      return res.status(400).json({ message: "Invalid todo id." });
    }

    try {
      const result = await TodoSvc.delete(id);
      return res.json({ message: result });
    } catch (error) {
      if (error instanceof InvalidTodoIdError) {
        return res.status(400).json({ message: error.message });
      }
      if (error instanceof TodoNotFoundError) {
        return res.status(404).json({ message: error.message });
      }
      return res.status(500).json({ message: error });
    }
  }
}
