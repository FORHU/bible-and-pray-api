import { Request, Response } from "express";
import Joi from "joi";
import { InvalidCredentialsError, InvalidRefreshTokenError } from "../models/auth.model";
import { EmailAlreadyRegisteredError, toPublicUser, UserNotFoundError } from "../models/user.model";
import AuthSvc from "../services/auth.service";
import UserSvc from "../services/user.service";

export default class AuthCtrl {
  static async signup(req: Request, res: Response) {
    const { email, password, displayName } = req.body;

    const schema = Joi.object({
      email: Joi.string().trim().lowercase().email().required(),
      password: Joi.string().min(8).max(128).required(),
      displayName: Joi.string().trim().max(100).optional(),
    });

    const { error, value } = schema.validate({ email, password, displayName });
    if (error) {
      return res.status(400).json({ message: error.message });
    }

    try {
      const { user, ...tokens } = await AuthSvc.signup(value);
      return res.status(201).json({ message: { ...tokens, user: toPublicUser(user) } });
    } catch (error) {
      if (error instanceof EmailAlreadyRegisteredError) {
        return res.status(409).json({ message: error.message });
      }
      return res.status(500).json({ message: error });
    }
  }

  static async login(req: Request, res: Response) {
    const { email, password } = req.body;

    const schema = Joi.object({
      email: Joi.string().trim().lowercase().email().required(),
      password: Joi.string().required(),
    });

    const { error, value } = schema.validate({ email, password });
    if (error) {
      return res.status(400).json({ message: error.message });
    }

    try {
      const { user, ...tokens } = await AuthSvc.login(value);
      return res.json({ message: { ...tokens, user: toPublicUser(user) } });
    } catch (error) {
      if (error instanceof InvalidCredentialsError) {
        return res.status(401).json({ message: error.message });
      }
      return res.status(500).json({ message: error });
    }
  }

  static async refresh(req: Request, res: Response) {
    const { refreshToken } = req.body;

    const schema = Joi.object({ refreshToken: Joi.string().required() });
    const { error } = schema.validate({ refreshToken });
    if (error) {
      return res.status(400).json({ message: error.message });
    }

    try {
      const result = await AuthSvc.refresh(refreshToken);
      return res.json({ message: result });
    } catch (error) {
      if (error instanceof InvalidRefreshTokenError) {
        return res.status(401).json({ message: error.message });
      }
      return res.status(500).json({ message: error });
    }
  }

  static async logout(req: Request, res: Response) {
    const { refreshToken } = req.body;

    const schema = Joi.object({ refreshToken: Joi.string().required() });
    const { error } = schema.validate({ refreshToken });
    if (error) {
      return res.status(400).json({ message: error.message });
    }

    try {
      const result = await AuthSvc.logout(refreshToken);
      return res.json({ message: result });
    } catch (error) {
      return res.status(500).json({ message: error });
    }
  }

  static async me(req: Request, res: Response) {
    try {
      const user = await UserSvc.findById(req.user.sub);
      if (!user) {
        return res.status(404).json({ message: "User not found." });
      }
      const roles = await UserSvc.rolesFor(user.id);
      return res.json({ message: { ...toPublicUser(user), roles } });
    } catch (error) {
      return res.status(500).json({ message: error });
    }
  }

  static async updateMe(req: Request, res: Response) {
    const schema = Joi.object({
      displayName: Joi.string().trim().max(100),
      city: Joi.string().trim().max(100),
      country: Joi.string().trim().max(100),
      church: Joi.string().trim().max(150),
    }).min(1);

    // Validated against req.body directly, not a destructured { displayName, city, ... } copy:
    // destructuring absent fields into explicit `undefined` keys would defeat .min(1) above,
    // since Joi counts a key's presence, not its value.
    const { error, value } = schema.validate(req.body);
    if (error) {
      return res.status(400).json({ message: error.message });
    }

    try {
      const { church: churchName, ...rest } = value;
      const user = await UserSvc.updateProfile(req.user.sub, { ...rest, churchName });
      return res.json({ message: toPublicUser(user) });
    } catch (error) {
      if (error instanceof UserNotFoundError) {
        return res.status(404).json({ message: error.message });
      }
      return res.status(500).json({ message: error });
    }
  }
}
