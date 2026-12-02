import UserRepo from "../repositories/user.repository";

export default class UserSvc {
  static findById(id: string) {
    return UserRepo.findById(id);
  }
}
