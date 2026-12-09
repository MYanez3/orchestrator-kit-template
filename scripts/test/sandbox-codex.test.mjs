// K-002: el sandbox de Codex en Windows corre los comandos con otro usuario (CodexSandboxUsers). Un venv cuyo
// Python base vive en el perfil del humano (AppData) no se puede ejecutar ahí: "Access is denied".
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { prompt } from '../despachar.mjs';
import { avisoPython, clasificarPrueba, pythonsBloqueados, venvsDelProyecto } from '../lib/sandbox-codex.mjs';

function proyecto() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orq-k002-'));
  const venv = (rel, home) => {
    fs.mkdirSync(path.join(root, rel, 'Scripts'), { recursive: true });
    fs.writeFileSync(path.join(root, rel, 'pyvenv.cfg'), `home = ${home}\ninclude-system-site-packages = false\nversion = 3.13.7\n`);
  };
  venv('engine/.venv', 'C:\\Users\\alguien\\AppData\\Local\\Programs\\Python\\Python313');
  venv('tools/env', 'C:\\Python314');
  venv('node_modules/pkg/.venv', 'C:\\no\\cuenta'); // nunca se mira adentro de node_modules
  return root;
}

test('K-002: encuentra los venvs del proyecto y su Python base, fuera de node_modules', () => {
  const root = proyecto();
  try {
    assert.deepEqual(venvsDelProyecto(root), [
      { carpeta: 'engine/.venv', home: 'C:\\Users\\alguien\\AppData\\Local\\Programs\\Python\\Python313' },
      { carpeta: 'tools/env', home: 'C:\\Python314' },
    ]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('K-002: clasifica la prueba en el sandbox con las salidas reales de codex sandbox', () => {
  assert.equal(clasificarPrueba({ status: 0, salida: 'Python 3.14.5\n' }), 'ok');
  assert.equal(clasificarPrueba({ status: 1, salida: "Unable to create process using 'E:\\p\\engine\\.venv\\Scripts\\python.exe --version': Access is denied.\n" }), 'bloqueado');
  assert.equal(clasificarPrueba({ status: 1, salida: 'windows sandbox failed: runner failed during SpawnChild: CreateProcessAsUserW failed: 5 (Access is denied.)' }), 'bloqueado');
  assert.equal(clasificarPrueba({ status: 2, salida: 'Error: the following required arguments were not provided' }), 'desconocido');
});

test('K-002: solo quedan los venvs que el sandbox no puede ejecutar', () => {
  const root = proyecto();
  try {
    const probados = [];
    const probar = (exe) => {
      probados.push(exe);
      return exe.includes(`engine${path.sep}.venv`) ? { status: 1, salida: 'Access is denied.' } : { status: 0, salida: 'Python 3.14.5' };
    };
    const b = pythonsBloqueados(root, probar);
    assert.deepEqual(b.map((x) => x.carpeta), ['engine/.venv']);
    assert.equal(probados.length, 2, 'prueba el python.exe de cada venv');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('K-002: el aviso le dice a Codex qué no puede correr y al humano cómo habilitarlo', () => {
  const b = [{ carpeta: 'engine/.venv', home: 'C:\\Users\\alguien\\AppData\\Local\\Programs\\Python\\Python313' }];
  const a = avisoPython(b);
  assert.match(a.humano, /icacls "C:\\Users\\alguien\\AppData\\Local\\Programs\\Python\\Python313" \/grant "CodexSandboxUsers:\(OI\)\(CI\)RX"/);
  assert.match(a.ia, /engine\/\.venv/);
  assert.match(a.ia, /no lo tildes/);
  const tarea = { id: 'T-009', titulo: 'x', archivo: 'tasks/T-009-x.md' };
  assert.match(prompt(tarea, 'codex', 'orq/T-009', [], null, [a.ia]), /engine\/\.venv/);
  assert.doesNotMatch(prompt(tarea, 'codex', 'orq/T-009'), /\.venv/);
});
