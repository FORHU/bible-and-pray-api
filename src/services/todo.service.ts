import { TTodoCreateOptions, TTodoUpdateOptions } from "../models/todo.model";
import TodoRepo from "../repositories/todo.repository";

export default class TodoSvc {
  static createTask(task: TTodoCreateOptions) {
    return TodoRepo.createTask(task);
  }

  static findById(id: string) {
    return TodoRepo.findById(id);
  }

  static update(task: TTodoUpdateOptions) {
    return TodoRepo.update(task);
  }

  static delete(id: string) {
    return TodoRepo.delete(id);
  }
}
