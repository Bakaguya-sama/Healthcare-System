import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AdminRole, UserRole } from '../domain/user.enums';
import { ADMIN_ROLES_KEY } from '../decorators/admin-roles.decorator';

@Injectable()
export class AdminRolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<AdminRole[]>(
      ADMIN_ROLES_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!required) return true;
    const user = context.switchToHttp().getRequest().user as
      | { role?: string; adminRole?: string }
      | undefined;
    return (
      user?.role === UserRole.ADMIN &&
      required.includes(user.adminRole as AdminRole)
    );
  }
}
