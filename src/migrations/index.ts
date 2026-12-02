import * as migration_20261202_075959_initial from './20261202_075959_initial';
import * as migration_20261202_114421_ships from './20261202_114421_ships';
import * as migration_20261202_114517_ships_source_ids from './20261202_114517_ships_source_ids';

export const migrations = [
  {
    up: migration_20261202_075959_initial.up,
    down: migration_20261202_075959_initial.down,
    name: '20261202_075959_initial',
  },
  {
    up: migration_20261202_114421_ships.up,
    down: migration_20261202_114421_ships.down,
    name: '20261202_114421_ships',
  },
  {
    up: migration_20261202_114517_ships_source_ids.up,
    down: migration_20261202_114517_ships_source_ids.down,
    name: '20261202_114517_ships_source_ids'
  },
];
