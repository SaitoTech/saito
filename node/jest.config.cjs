// These archived specs contain only commented-out tests.
const legacySpecIgnores = [
  '<rootDir>/tests/lib/saito/block.spec.ts',
  '<rootDir>/tests/lib/saito/crypto.spec.ts',
  '<rootDir>/tests/lib/saito/peer.spec.ts',
  '<rootDir>/tests/lib/saito/slip.spec.ts',
  '<rootDir>/tests/lib/saito/core/storage-core.spec.ts'
];

module.exports = {
  testEnvironment: 'node',
  roots: ['<rootDir>/tests'],
  testMatch: ['**/*.spec.ts', '**/*.spec.js'],
  moduleFileExtensions: ['ts', 'tsx', 'js', 'jsx', 'json', 'node'],
  modulePathIgnorePatterns: ['<rootDir>/dist/'],
  watchPathIgnorePatterns: ['<rootDir>/dist/'],
  testPathIgnorePatterns: ['/node_modules/', '<rootDir>/dist/', ...legacySpecIgnores],
  transform: {
    '^.+\\.tsx?$': 'ts-jest',
    '/sanitize-html/node_modules/.+\\.js$': ['babel-jest', { presets: ['@babel/preset-env'] }]
  },
  // Jest 27 needs CommonJS for sanitize-html's ESM parser dependencies.
  transformIgnorePatterns: ['<rootDir>/node_modules/(?!sanitize-html/node_modules/)'],
  // ts-jest 27 reads its options from globals.
  globals: {
    'ts-jest': {
      tsconfig: '<rootDir>/config/build/tsconfig.json',
      diagnostics: false
    }
  },
  moduleNameMapper: {
    // jsdom's parser has a decode entry Jest 27 can resolve. sanitize-html's uses package exports.
    '^entities/decode$': [
      'entities/decode',
      require.resolve('entities/decode', { paths: [require.resolve('sanitize-html')] })
    ],
    '^saito-js$': '<rootDir>/node_modules/saito-js/index.node.js',
    '^saito-js/(.*)$': '<rootDir>/node_modules/saito-js/$1'
  }
};
