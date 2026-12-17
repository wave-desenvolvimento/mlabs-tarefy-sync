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

import { matchClient, extractProfiles } from '../lib/mapping.js';

test('casa perfil do mLabs com cliente do Tarefy', () => {
  const clients = [{ id: 1, name: 'FINI' }, { id: 2, name: 'WAVE' }, { id: 3, name: 'WAVE | MARKETING' }, { id: 4, name: 'RUG LEATHER & CO' }, { id: 5, name: 'Cook Eletroraro' }];
  assert.equal(matchClient('Fini Doces', clients).id, 1);
  assert.equal(matchClient('Wave Marketing', clients).id, 3);
  assert.equal(matchClient('Rug Leather', clients).id, 4);
  assert.equal(matchClient('Cook Eletroraro Oficial', clients).id, 5);
  assert.equal(matchClient('Digital Club', clients), null);
});

test('extrai perfis do list_profiles', () => {
  const m = extractProfiles({ content: [{ type: 'text', text: JSON.stringify({ profiles: [{ id: 'ext_1', name: 'Fini' }] }) }] });
  assert.equal(m.get('ext_1'), 'Fini');
});

import { friendlyTitle } from '../lib/mapping.js';
test('título amigável', () => {
  assert.equal(friendlyTitle('Reels - Black Friday', 'Digital Club'), 'Reels - Black Friday · Digital Club');
  assert.equal(friendlyTitle('Post', undefined), 'Post');
});

import { matchUser, creatorName } from '../lib/mapping.js';
test('criador do mLabs vira usuário do Tarefy', () => {
  const users = [{ id: 1, name: 'Isadora de Moura Brandini' }, { id: 2, name: 'Chris Souza' }, { id: 3, name: 'Caique Santanna' }, { id: 4, name: 'Flávia Martins' }];
  assert.equal(matchUser('Chris', users).id, 2);
  assert.equal(matchUser('Flavia', users).id, 4);
  assert.equal(matchUser('Isadora de Moura Brandini', users).id, 1);
  assert.equal(matchUser('Isabella', users), null);
  assert.equal(creatorName({ collaborators: [{ type: 'owner_demand', name: 'Isabella' }, { type: 'creator', name: 'Chris' }] }), 'Chris');
});

test('extractMlabsItems junta demandas de todos os grupos de status', async () => {
  const { extractMlabsItems } = await import('../lib/mapping.js');
  const result = { structuredContent: { groups: [
    { status: 'waiting_for_content', label: 'Conteúdo', items: [{ id: 'ext_a', title: 'A' }] },
    { status: 'draft', label: 'Rascunho', items: [] },
    { status: 'approved_and_schedule', label: 'Aprovado', items: [{ id: 'ext_b', title: 'B' }, { id: 'ext_a', title: 'A' }] },
  ] } };
  const items = extractMlabsItems(result);
  assert.deepEqual(items.map((i) => i.id), ['ext_a', 'ext_b']);
});

test('designerName prefere quem está marcado como design na equipe de criação', async () => {
  const { designerName } = await import('../lib/mapping.js');
  const raw = { collaborators: [{ type: 'owner_demand', name: 'Isabella' }, { type: 'creator', name: 'Caique', editor: true, design: false }, { type: 'creator', name: 'Chris', design: true }] };
  assert.equal(designerName(raw), 'Chris');
  assert.equal(designerName({ collaborators: [{ type: 'creator', name: 'Caique' }] }), 'Caique');
  assert.equal(designerName({}), null);
});
