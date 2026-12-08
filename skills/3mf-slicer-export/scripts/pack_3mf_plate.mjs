#!/usr/bin/env node
/**
 * Re-exports and invokes the shared Geometry-Only 3MF Build-Plate Arranger from
 * `skills/3d-printing-project/scripts/pack_3mf_plate.mjs` so `<3mf-slicer-export>/scripts/pack_3mf_plate.mjs`
 * works directly from either skill directory without duplicating logic.
 */
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildSlicerSetup,
  estimatePartFilament,
  MATERIAL_DB,
  PRINTER_PRESETS,
  resolveMaterialInfo,
  resolvePrinterProfile,
  runCli,
} from '../../3d-printing-project/scripts/pack_3mf_plate.mjs';

export {
  buildSlicerSetup,
  estimatePartFilament,
  MATERIAL_DB,
  PRINTER_PRESETS,
  resolveMaterialInfo,
  resolvePrinterProfile,
  runCli,
};

if (process.argv[1] && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(resolve(process.argv[1]))) {
  runCli();
}
