const path = require('path');
const webpack = require('webpack');
const MiniCssExtractPlugin = require("mini-css-extract-plugin");
const CssMinimizerPlugin = require("css-minimizer-webpack-plugin");


// `webpack --env production` builds the smaller, minified bundle that is
// committed and served by the sites. Plain `webpack` keeps sourcemaps readable
// for local debugging.
module.exports = (env) => ({
    entry: {
        // uiLib.css is also produced.
        uiLib: "./js/uiLib.js",
    },
    output: {
        filename: "[name]-bundle.js",
        chunkFilename: "[name]-chunk.js",
        path: path.resolve(__dirname, '../static/webpack_dist'),
        libraryTarget: 'var',
        library: 'module_[name]',
        publicPath: 'auto',
        clean: true,
    },
    mode: env && env.production ? "production" : "development",
    plugins: [
        new MiniCssExtractPlugin({
            filename: "[name].css",
            chunkFilename: "[name].css",
        }),
        // ninada optionally references Node builtins and optional peer packages (webml-kit,
        // onnxruntime-node); we pass onnxruntime-web explicitly in textToSpeech.js.
        new webpack.IgnorePlugin({
            resourceRegExp: /^(node:fs\/promises|node:path|onnxruntime-node|onnxruntime-web|webml-kit)$/,
        }),
    ],
    module: {
        rules: [
            {
                // MiniCssExtractPlugin for making css file. 
                // Also essential for css import statements in js code.
                test: /.css$/,
                use: [MiniCssExtractPlugin.loader, "css-loader"],
            },
            {
                test: /\.(png|jp(e*)g|svg)$/,
                use: [{
                    loader: 'url-loader',
                    options: {
                        limit: 8000, // Convert images < 8kb to base64 strings
                        name: 'images/[hash]-[name].[ext]'
                    }
                }]
            },
        ]
    },
    optimization: {
        usedExports: true,
        minimizer: [
            // `...` keeps webpack's default JS minimizers (terser) active.
            `...`,
            new CssMinimizerPlugin(),
        ],
    },

});