import { SetMetadata } from '@nestjs/common';
import { Permission } from '@wcs-rh/shared';

export const PERMISSIONS_KEY = 'requiredPermissions';

/** Every listed permission is required. Routes without this decorator only require authentication. */
export const RequirePermissions = (
  ...permissions: Permission[]
): MethodDecorator & ClassDecorator => SetMetadata(PERMISSIONS_KEY, permissions);
