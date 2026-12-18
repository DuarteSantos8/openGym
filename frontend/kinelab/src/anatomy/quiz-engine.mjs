// Grading core retained from L06-study/input/quiz-engine.mjs.
import { DEVELOPMENT_CATALOG } from './catalog.mjs';
import { projectDevelopmentSchematic } from './neuro-schematic.mjs';
import { isStudyId, isStudyText, studyDataField, studyFields, studyLabelKey, studyList, studyRefs } from './study-content-fields.mjs';
import { fitStudyCue } from './study-cue.mjs';

const hasText = (value) => typeof value === 'string' && value.trim() !== '';
const isId = (value) => hasText(value) && value.trim() === value;

export function createQuiz({ questions, seed = 0, structureIds } = {}) {
  if (!Array.isArray(questions) || questions.length === 0) {
    throw new TypeError('questions must be a non-empty array');
  }
  if (!(structureIds instanceof Set)) throw new TypeError('structureIds must be a Set');
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) {
    throw new TypeError('seed must be an unsigned 32-bit integer');
  }

  const questionIds = new Set();
  const bank = Array.from(questions, (question) => {
    const { id, structureId, prompt, textPrompt, choices, correctChoiceId, feedback } = question ?? {};
    if (!isId(id)) throw new TypeError('question ID must be a non-blank string without surrounding whitespace');
    if (questionIds.has(id)) throw new TypeError(`duplicate question ID: ${id}`);
    questionIds.add(id);
    if (!isId(structureId) || !structureIds.has(structureId)) {
      throw new TypeError(`question ${id}: missing or unknown structure ID`);
    }

    for (const [name, text] of [['prompt', prompt], ['textPrompt', textPrompt], ['feedback', feedback]]) {
      if (!hasText(text)) throw new TypeError(`question ${id}: ${name} must be non-blank text`);
    }
    if (!Array.isArray(choices) || choices.length < 2) {
      throw new TypeError(`question ${id}: at least two choices are required`);
    }
    const choiceIds = new Set();
    const publicChoices = Array.from(choices, (choice) => {
      const { id: choiceId, text } = choice ?? {};
      if (!isId(choiceId)) throw new TypeError(`question ${id}: invalid or missing choice ID`);
      if (choiceIds.has(choiceId)) throw new TypeError(`question ${id}: duplicate choice ID: ${choiceId}`);
      if (!hasText(text)) throw new TypeError(`question ${id}: choice text must be non-blank`);
      choiceIds.add(choiceId);
      return Object.freeze({ id: choiceId, text });
    });
    if (!isId(correctChoiceId) || !choiceIds.has(correctChoiceId)) {
      throw new TypeError(`question ${id}: correctChoiceId must match exactly one choice ID`);
    }
    return {
      publicFields: { id, prompt, textPrompt, choices: Object.freeze(publicChoices) },
      correctChoiceId,
      feedback,
    };
  });

  // Shuffle only the private question array; retain each question's authored choice order.
  let state = seed;
  for (let i = bank.length - 1; i > 0; i -= 1) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const j = Math.floor((state / 0x100000000) * (i + 1));
    [bank[i], bank[j]] = [bank[j], bank[i]];
  }

  let cursor = 0;
  let active = null;
  let correct = 0;
  let answered = 0;

  function next() {
    const question = bank[cursor];
    if (!question) {
      active = null;
      return null;
    }
    cursor += 1;
    // Each showing has a fresh handle, even after replaying the same seed.
    const view = Object.freeze({ ...question.publicFields });
    active = { question, view, result: null };
    return view;
  }

  function answer(view, choiceId) {
    if (!active || active.view !== view || active.result || !view.choices.some(({ id }) => id === choiceId)) {
      return false;
    }
    const { correctChoiceId, feedback } = active.question;
    const isCorrect = choiceId === correctChoiceId;
    active.result = Object.freeze({ choiceId, correctChoiceId, correct: isCorrect, feedback });
    answered += 1;
    if (isCorrect) correct += 1;
    return true;
  }

  function reset() {
    cursor = 0;
    active = null;
    correct = 0;
    answered = 0;
  }

  return {
    next,
    answer,
    reveal: () => active?.result ?? null,
    score: () => ({ correct, answered, total: bank.length }),
    reset,
  };
}

// The local practical is about the authored schematic only. Choice IDs do not
// encode correctness. No question, key, or asset is loaded from an external source.
const names = new Map(DEVELOPMENT_CATALOG.map(({ id, name }) => [id, name]));
const question = (id, structureId, textPrompt, options, feedback) => {
  const ids = ['a', 'b', 'c'];
  return {
    id, structureId, focusId: structureId, prompt: 'Which structure matches the cue?', textPrompt, feedback,
    choices: options.map((option, index) => ({ id: ids[index], text: names.get(option) })),
    correctChoiceId: ids[options.indexOf(structureId)],
  };
};
const questions = [
  question('fixture-p01', 'fixture-crown-junction',
    'Find the diamond-shaped node at the top, above the middle relay.',
    ['fixture-lower-hub', 'fixture-crown-junction', 'fixture-west-terminal'],
    'Both drawn routes start at the diamond at the top of the model.'),
  question('fixture-p02', 'fixture-lower-hub',
    'Find the box below the central relay where the two drawn branches split.',
    ['fixture-lower-hub', 'fixture-east-gate', 'fixture-axial-relay'],
    'The lower box is the last shared node before the drawn routes split.'),
  question('fixture-p03', 'fixture-west-gate',
    'Find the triangular node on the west (front-view left) branch, between the shared hub and its endpoint.',
    ['fixture-east-gate', 'fixture-west-terminal', 'fixture-west-gate'],
    'The west branch passes through this triangle before it reaches its endpoint.'),
  question('fixture-p04', 'fixture-east-terminal',
    'Find the faceted endpoint on the east (front-view right) branch, past its triangular gate.',
    ['fixture-crown-junction', 'fixture-east-terminal', 'fixture-east-gate'],
    'The east branch ends here, after its triangular node.'),
];

export function createDevelopmentPractical() {
  return createPractical(questions, new Set(names.keys()), projectDevelopmentSchematic);
}

// The attribution check is release-local. Only the released catalog supplies
// answer labels, while keys and focus IDs stay inside each practical instance.
export function prepareStudyPractical(input, catalog, project, attributionOf, structureCredits) {
  const rows = studyList(input, 1, 32);
  if (!rows) return null;
  const records = new Map(catalog.map((row) => [row.id, row]));
  const ids = new Set();
  const questions = [];
  for (const entry of rows) {
    const id = studyDataField(entry, 'id');
    if (!isStudyId(id) || ids.has(id)) return null;
    const itemCredit = attributionOf(entry);
    const row = studyFields(entry, ['id', 'kind', 'focusId', 'prompt', 'textPrompt', 'choices', 'correctChoiceId',
      'feedback', 'sourceRefs', 'license']);
    if (!itemCredit || !row || !isStudyText(row.prompt, 512) || !isStudyText(row.textPrompt, 512) || !isStudyText(row.feedback)) return null;
    // A visual item still requires an actual, validated linked mesh and its
    // approved text cue. A difficult projection isn't invalid source geometry.
    if (row.kind === 'identification' ? row.focusId !== row.correctChoiceId || !records.get(row.focusId)?.meshId
      : row.kind !== 'function' || row.focusId !== null) return null;
    const choices = studyRefs(row.choices, records, 2, 6);
    if (!choices?.includes(row.correctChoiceId)) return null;
    const labels = choices.map((id) => records.get(id).name);
    if (new Set(labels.map(studyLabelKey)).size !== labels.length) return null;
    const note = records.get(row.correctChoiceId).clinicalNote;
    ids.add(row.id);
    questions.push({
      id: row.id, structureId: row.correctChoiceId, focusId: row.focusId,
      prompt: row.prompt, textPrompt: row.textPrompt,
      choices: labels.map((text, i) => ({ id: String(i + 1), text })),
      correctChoiceId: String(choices.indexOf(row.correctChoiceId) + 1),
      feedback: row.feedback + (note ? ` Learning note: ${note}` : ''),
      attribution: Object.freeze({ item: itemCredit, note: note ? structureCredits.get(row.correctChoiceId).description : null,
        geometry: row.focusId ? structureCredits.get(row.focusId).geometry : null }),
    });
  }
  const structureIds = new Set(records.keys());
  return () => createPractical(questions, structureIds, project, true);
}

const TEXT_ONLY_CUE = Object.freeze({ kind: 'text-only' });

function createPractical(questions, structureIds, project, focusOverlay = false) {
  const quiz = createQuiz({ questions, seed: 0x4b4c, structureIds });
  const byId = new Map(questions.map((question) => [question.id, question]));
  let active = null;
  return Object.freeze({
    next() {
      if (active !== null && !quiz.reveal()) return null;
      active = quiz.next();
      return active;
    },
    preview(view) {
      if (!view || view !== active) return null;
      const target = byId.get(view.id).focusId;
      if (target === null) return null;
      const front = project({
        yaw: 0, pitch: 0,
        highlightedId: target,
        dimUnmarked: !focusOverlay,
      });
      const scene = focusOverlay ? fitStudyCue(front) : front;
      if (!scene) return TEXT_ONLY_CUE;
      // The mark is a visual cue, not catalog metadata or a grading key.
      return { ...scene, focusOverlay, items: scene.items.map(({ id, ...shape }) => shape) };
    },
    answer: quiz.answer,
    reveal() {
      const result = quiz.reveal();
      return result && focusOverlay ? Object.freeze({ ...result, attribution: byId.get(active.id).attribution }) : result;
    },
    score: quiz.score,
    reset() { active = null; quiz.reset(); },
  });
}
