import RoleRepo from "../repositories/role.repository";
import UserRepo from "../repositories/user.repository";

export default class UserSvc {
  static findById(id: string) {
    return UserRepo.findById(id);
  }

  /** Staff roles (admin, moderator); empty for everyone else. */
  static rolesFor(id: string) {
    return RoleRepo.rolesFor(id);
  }
}
