// These archived specs contain only commented-out tests.
const legacySpecIgnores = [
  '<rootDir>/tests/lib/saito/block.spec.ts',
  '<rootDir>/tests/lib/saito/crypto.spec.ts',
  '<rootDir>/tests/lib/saito/peer.spec.ts',
  '<rootDir>/tests/lib/saito/slip.spec.ts',
  '<rootDir>/tests/lib/saito/core/storage-core.spec.ts'
];

// Jest 27 needs CommonJS for the ESM packages shared by the HTML parsers.
const htmlPackages =
  '(?:sanitize-html/node_modules|dom-serializer|domelementtype|domhandler|domutils|entities)';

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
    [`/node_modules/${htmlPackages}/.+\\.js$`]: ['babel-jest', { presets: ['@babel/preset-env'] }]
  },
  transformIgnorePatterns: [`<rootDir>/node_modules/(?!${htmlPackages}/)`],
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
