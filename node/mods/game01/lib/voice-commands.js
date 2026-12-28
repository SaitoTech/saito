/**
 * Configured Game01 voice commands.
 *
 * Thresholds come from the current Sherpa WenetSpeech keyword tests.
 * They are starting values, not a substitute for a real-speaker evaluation.
 */
const VOICE_COMMANDS = [
  {
    label: '跳',
    action: 'JUMP',
    input: 'jump',
    score: 1.5,
    tokens: ['t', 'iào'],
    threshold: 0.15
  },
  {
    label: '快跑',
    action: 'RUN',
    input: 'run',
    score: 1.5,
    tokens: ['k', 'uài', 'p', 'ǎo'],
    threshold: 0.2
  },
  {
    label: '停',
    action: 'STOP',
    input: 'stop',
    score: 1.5,
    tokens: ['t', 'íng'],
    threshold: 0.15
  },
  {
    label: '左',
    action: 'LEFT',
    input: 'left',
    score: 1.5,
    tokens: ['z', 'uǒ'],
    threshold: 0.15
  },
  {
    label: '右',
    action: 'RIGHT',
    input: 'right',
    score: 1.5,
    tokens: ['y', 'òu'],
    threshold: 0.15
  }
];

function keywordEntries() {
  return VOICE_COMMANDS.map((command) => ({
    label: command.label,
    score: command.score,
    matches: [
      {
        tokens: command.tokens,
        threshold: command.threshold,
        score: command.score
      }
    ]
  }));
}

function commandForLabel(label) {
  return VOICE_COMMANDS.find((command) => command.label === label) || null;
}

module.exports = {
  VOICE_COMMANDS,
  keywordEntries,
  commandForLabel
};
