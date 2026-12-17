#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { comoGithub, comoJson, comoTexto, listaDeReglas, type Revisado } from './formatos.ts';
import { REGLAS } from './reglas/indice.ts';
import { revisar } from './revisar.ts';

const AYUDA = `Uso: revisor-plsql [opciones] <archivo o carpeta>...

  --formato <texto|json|github>   Cómo se escribe el resultado (texto)
  --sin <regla,regla>             Reglas que no se aplican
  --estricto                      Termina con error también si hay avisos
  --reglas                        Muestra las reglas y sale
  --ayuda                         Muestra esto y sale

Con «-» lee de la entrada estándar. Termina con 1 si hay errores y con 2 si algo
no se ha podido leer.`;

const EXTENSIONES = new Set(['.sql', '.pls', '.plsql', '.pks', '.pkb', '.pck', '.prc', '.fnc', '.trg', '.tpb']);
const FORMATOS = ['texto', 'json', 'github'];

class ErrorDeUso extends Error {}

function archivosDe(ruta: string): string[] {
  if (ruta === '-') return [ruta];
  if (!existsSync(ruta)) throw new ErrorDeUso(`No existe «${ruta}».`);
  if (!statSync(ruta).isDirectory()) return [ruta];
  return readdirSync(ruta, { withFileTypes: true })
    .filter((e) => !e.name.startsWith('.') && e.name !== 'node_modules')
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((e) => {
      const dentro = join(ruta, e.name);
      if (e.isDirectory()) return archivosDe(dentro);
      return e.isFile() && EXTENSIONES.has(extname(e.name).toLowerCase()) ? [dentro] : [];
    });
}

function opciones() {
  try {
    return parseArgs({
      allowPositionals: true,
      options: {
        formato: { type: 'string', default: 'texto' },
        sin: { type: 'string', default: '' },
        estricto: { type: 'boolean', default: false },
        reglas: { type: 'boolean', default: false },
        ayuda: { type: 'boolean', short: 'h', default: false },
      },
    });
  } catch (error) {
    throw new ErrorDeUso((error as Error).message);
  }
}

function principal(): number {
  const { values, positionals } = opciones();
  if (values.ayuda) return console.log(AYUDA), 0;
  if (values.reglas) return console.log(listaDeReglas()), 0;
  if (positionals.length === 0) throw new ErrorDeUso(`Falta decir qué revisar.\n\n${AYUDA}`);
  if (!FORMATOS.includes(values.formato)) throw new ErrorDeUso(`El formato puede ser ${FORMATOS.join(', ')}.`);

  const excluidas = new Set(values.sin.split(',').map((r) => r.trim()).filter(Boolean));
  for (const id of excluidas) {
    if (!REGLAS.some((r) => r.id === id)) throw new ErrorDeUso(`No hay ninguna regla «${id}». Usa --reglas para verlas.`);
  }
  const activas = REGLAS.filter((r) => !excluidas.has(r.id));

  const archivos = [...new Set(positionals.flatMap(archivosDe))];
  if (archivos.length === 0) throw new ErrorDeUso('No hay archivos de PL/SQL en esa carpeta.');
  const revisados: Revisado[] = archivos.map((archivo) => {
    const codigo = readFileSync(archivo === '-' ? 0 : archivo, 'utf8').replace(/^﻿/, '');
    return { archivo: archivo === '-' ? 'entrada' : archivo, codigo, hallazgos: revisar(codigo, activas) };
  });

  const conColor = process.stdout.isTTY === true && !process.env.NO_COLOR;
  const salida = values.formato === 'json' ? comoJson(revisados) : values.formato === 'github' ? comoGithub(revisados) : comoTexto(revisados, conColor);
  if (salida) console.log(salida);

  const todos = revisados.flatMap((r) => r.hallazgos);
  return todos.some((h) => h.gravedad === 'error' || (values.estricto && h.gravedad === 'aviso')) ? 1 : 0;
}

try {
  process.exitCode = principal();
} catch (error) {
  console.error(error instanceof ErrorDeUso ? error.message : `No se ha podido revisar: ${(error as Error).message}`);
  process.exitCode = 2;
}
