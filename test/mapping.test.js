import { test } from 'node:test';
import assert from 'node:assert/strict';
import { marker, parseMarker, extractMlabsItems, fill } from '../lib/mapping.js';

test('marcador vai e volta pelo título', () => {
  const title = `${marker('abc-123')} Ajustar legenda do post`;
  assert.equal(parseMarker(title), 'abc-123');
  assert.equal(parseMarker('Tarefa comum'), null);
});

test('extrai itens de resposta em texto JSON', () => {
  const result = {
    content: [{ type: 'text', text: JSON.stringify({ data: { tasks: [
      { id: 7, title: 'Aprovar carrossel', url: 'https://x/7', profile_name: 'Digital Club' },
      { caption: 'sem id, ignora' },
    ] } }) }],
  };
  const items = extractMlabsItems(result);
  assert.equal(items.length, 1);
  assert.equal(items[0].id, '7');
  assert.match(items[0].description, /Link: https:\/\/x\/7/);
  assert.match(items[0].description, /Perfil: Digital Club/);
});

test('extrai itens de structuredContent', () => {
  const items = extractMlabsItems({ structuredContent: [{ task_id: 'a1', caption: 'Post de Natal' }] });
  assert.equal(items[0].id, 'a1');
  assert.equal(items[0].title, 'Post de Natal');
});

test('preenche template de argumentos', () => {
  assert.deepEqual(fill({ task_id: '{{mlabsId}}', n: ['{{status}}'] }, { mlabsId: 9, status: 1 }), { task_id: '9', n: ['1'] });
});
