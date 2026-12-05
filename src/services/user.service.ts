import { TUserUpdateOptions } from "../models/user.model";
import ChurchRepo from "../repositories/church.repository";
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

  static async updateProfile(userId: string, input: TUserUpdateOptions) {
    const { churchName, ...rest } = input;
    const churchId = churchName ? (await ChurchRepo.findOrCreateByName(churchName)).id : undefined;

    return UserRepo.update(userId, { ...rest, churchId });
  }
}
