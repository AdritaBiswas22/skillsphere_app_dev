import { ROLES_KEY } from '../../common/decorators/roles.decorator.js';
import { AdminModule } from './admin.module.js';
import { DisputesController } from './disputes/disputes.controller.js';
import { RESOLUTION_LAUNCHED } from './disputes/resolution-launch.js';

/** Nest's own metadata keys for @Module({ controllers }) and @Controller(path). */
const CONTROLLERS = 'controllers';
const PATH = 'path';

const controllers = (): Function[] =>
  Reflect.getMetadata(CONTROLLERS, AdminModule) ?? [];

describe('AdminModule', () => {
  it('requires the ADMIN role, under /admin, for every controller', () => {
    for (const controller of controllers()) {
      expect(Reflect.getMetadata(ROLES_KEY, controller)).toEqual(['ADMIN']);
      expect(Reflect.getMetadata(PATH, controller)).toMatch(/^admin(\/|$)/);
    }
  });

  it('registers the dispute endpoints only after the Phase 12 launch', () => {
    expect(controllers()).toEqual(
      RESOLUTION_LAUNCHED ? [DisputesController] : [],
    );
  });

  it('puts the dispute endpoints at /admin/disputes', () => {
    expect(Reflect.getMetadata(PATH, DisputesController)).toBe(
      'admin/disputes',
    );
    expect(Reflect.getMetadata(ROLES_KEY, DisputesController)).toEqual([
      'ADMIN',
    ]);
  });
});
