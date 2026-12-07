const path = require('path');
const webpack = require('webpack');

function compile(entry, filename) {
  return new Promise((resolve, reject) => {
    webpack(
      {
        mode: 'production',
        optimization: { minimize: filename !== 'blake3.js' },
        target: 'web',
        entry: path.resolve(__dirname, entry),
        output: {
          path: path.resolve(__dirname, '..'),
          filename: filename,
          publicPath: '/recovery/js/',
          iife: true
        },
        resolve: {
          fallback: {
            buffer: require.resolve('buffer/'),
            crypto: require.resolve('crypto-browserify'),
            stream: require.resolve('stream-browserify'),
            path: require.resolve('path-browserify'),
            vm: false,
            fs: false
          }
        },
        plugins: [
          new webpack.ProvidePlugin({
            Buffer: ['buffer', 'Buffer'],
            process: 'process/browser'
          })
        ],
        experiments: {
          asyncWebAssembly: true
        },
        performance: { hints: false }
      },
      (err, stats) => {
        if (err) {
          reject(err);
          return;
        }
        if (stats.hasErrors()) {
          reject(new Error(stats.toString({ colors: false, errors: true })));
          return;
        }
        resolve(stats.toString({ colors: false, assets: true }));
      }
    );
  });
}

// blake3.js is the wasm-bindgen browser build, copied as a classic script.
// Webpack's wasm cycle initializes that glue before __wbindgen_throw exists.
Promise.all([compile('secp256k1-entry.js', 'secp256k1.js')])
  .then((results) => {
    results.forEach((result) => console.log(result));
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
