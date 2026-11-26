const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const core = require('C:/Users/AKTASSAK/AppData/Roaming/npm/node_modules/@bubblewrap/cli/node_modules/@bubblewrap/core');
const { TwaManifest, TwaGenerator, KeyTool, JdkHelper, Config, ConsoleLog } = core;

async function main() {
    const log = new ConsoleLog('twa-builder');
    const projectRoot = path.resolve(__dirname, '..');
    const outputDir = path.join(projectRoot, 'android-twa');
    const keystorePath = path.join(projectRoot, 'caglabufe.keystore');
    const keystorePassword = 'caglabufe2024';
    const keyAlias = 'caglabufe';

    console.log('=== Step 1: Loading Bubblewrap Config & JDK ===');
    const config = await Config.loadConfig('C:/Users/AKTASSAK/.bubblewrap/config.json');
    if (!config) {
        throw new Error('Could not load Bubblewrap config from C:/Users/AKTASSAK/.bubblewrap/config.json');
    }
    const jdkHelper = new JdkHelper(process, config);
    const keyTool = new KeyTool(jdkHelper, log);

    console.log('=== Step 2: Creating Keystore ===');
    const keyOptions = {
        path: keystorePath,
        alias: keyAlias,
        password: keystorePassword,
        keypassword: keystorePassword,
        fullName: 'Burak Aktas',
        organization: 'Cagla Bufe',
        organizationalUnit: 'Mobile',
        country: 'TR'
    };

    if (!fs.existsSync(keystorePath)) {
        console.log('Generating new signing keystore at', keystorePath);
        await keyTool.createSigningKey(keyOptions, false);
    } else {
        console.log('Using existing keystore at', keystorePath);
    }

    console.log('=== Step 3: Extracting SHA-256 Fingerprint ===');
    const keyInfo = await keyTool.keyInfo(keyOptions);
    const sha256 = keyInfo.fingerprints.get('SHA256');
    console.log('Key SHA-256 Fingerprint:', sha256);

    const assetLinksDir = path.join(projectRoot, 'public', '.well-known');
    if (!fs.existsSync(assetLinksDir)) {
        fs.mkdirSync(assetLinksDir, { recursive: true });
    }
    const assetLinksPath = path.join(assetLinksDir, 'assetlinks.json');
    const assetLinksContent = JSON.stringify([
        {
            relation: ["delegate_permission/common.handle_all_urls"],
            target: {
                namespace: "android_app",
                package_name: "com.caglabufe.market",
                sha256_cert_fingerprints: [sha256]
            }
        }
    ], null, 2);
    fs.writeFileSync(assetLinksPath, assetLinksContent, 'utf8');
    console.log('Wrote assetlinks.json to:', assetLinksPath);

    console.log('=== Step 4: Generating TWA Manifest ===');
    const webManifest = await TwaManifest.fromWebManifest('https://caglabufe.shop/manifest.json');
    webManifest.packageId = 'com.caglabufe.market';
    webManifest.host = 'caglabufe.shop';
    webManifest.name = 'Çağla Büfe & Market';
    webManifest.launcherName = 'Çağla Büfe';
    webManifest.signingKey = {
        path: keystorePath,
        alias: keyAlias
    };
    webManifest.fingerprints = [{ value: sha256 }];
    webManifest.appVersionName = '1.0.0';
    webManifest.appVersionCode = 1;

    if (fs.existsSync(outputDir)) {
        fs.rmSync(outputDir, { recursive: true, force: true });
    }
    fs.mkdirSync(outputDir, { recursive: true });

    console.log('=== Step 5: Generating TWA Project Files ===');
    const twaGenerator = new TwaGenerator();
    await twaGenerator.createTwaProject(outputDir, webManifest, log);
    console.log('TWA project generated at:', outputDir);

    // Write twa-manifest.json in the output directory
    const manifestJsonPath = path.join(outputDir, 'twa-manifest.json');
    fs.writeFileSync(
        manifestJsonPath,
        JSON.stringify(webManifest.toJson(), null, 2),
        'utf8'
    );
    console.log('Wrote twa-manifest.json at:', manifestJsonPath);

    console.log('=== Step 6: Building with Bubblewrap Build ===');
    const env = Object.assign({}, process.env, {
        BUBBLEWRAP_KEYSTORE_PASSWORD: keystorePassword,
        BUBBLEWRAP_KEY_PASSWORD: keystorePassword,
        JAVA_HOME: config.jdkPath,
        ANDROID_HOME: config.androidSdkPath,
        PATH: `${path.join(config.jdkPath, 'bin')};${process.env.PATH}`
    });

    console.log('Running bubblewrap build in', outputDir);
    execSync('bubblewrap build --skipPwaValidation', {
        cwd: outputDir,
        env: env,
        stdio: 'inherit'
    });

    console.log('=== Step 7: Checking Output Artifacts ===');
    const files = fs.readdirSync(outputDir);
    const aabFiles = files.filter(f => f.endsWith('.aab'));
    const apkFiles = files.filter(f => f.endsWith('.apk'));
    console.log('Generated AAB files:', aabFiles);
    console.log('Generated APK files:', apkFiles);

    if (aabFiles.length > 0) {
        const srcAab = path.join(outputDir, aabFiles[0]);
        const destAab = path.join(projectRoot, 'app-release-bundle.aab');
        fs.copyFileSync(srcAab, destAab);
        const sizeMb = (fs.statSync(destAab).size / (1024 * 1024)).toFixed(2);
        console.log(`\n🎉 SUCCESS! Ready for Play Store upload: ${destAab} (${sizeMb} MB)`);
    }
}

main().catch(err => {
    console.error('Fatal error during TWA build:', err);
    process.exit(1);
});
