import { bulkSinLimite, comparacionConNull, comparacionConsigoMisma, notInSubconsulta, selectAsterisco, sqlEnBucle } from './consultas.ts';
import { codigoInalcanzable, erroresSilenciados } from './errores.ts';
import { variableSinUsar } from './limpieza.ts';
import type { Regla } from './regla.ts';
import { inyeccionSql } from './seguridad.ts';
import { commitEnBucle, commitEnDisparador } from './transacciones.ts';

export const REGLAS: readonly Regla[] = [
  erroresSilenciados,
  inyeccionSql,
  comparacionConsigoMisma,
  comparacionConNull,
  commitEnDisparador,
  commitEnBucle,
  sqlEnBucle,
  bulkSinLimite,
  codigoInalcanzable,
  notInSubconsulta,
  selectAsterisco,
  variableSinUsar,
];
