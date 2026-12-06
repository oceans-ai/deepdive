const fs = require('fs');
const yaml = require('js-yaml');

const yamlFile = `${process.argv[2]}.yaml`;
const envPath = 'src/environments/environment.ts';
const firebaserc = '.firebaserc';

try {
    const fileContents = fs.readFileSync(`${yamlFile}`, 'utf8');
    const data = yaml.safeLoad(fileContents);
    const envConfigFile = `
    export const environment = {
        production: false,
        keycloak: {
          issuer: '${process.env._KEYCLOAK_ISSUER || data.substitutions._KEYCLOAK_ISSUER}',
          clientId: '${process.env._KEYCLOAK_CLIENT || data.substitutions._KEYCLOAK_CLIENT || 'deepdive-app'}',
          apiUrl: '${process.env._API_URL || data.substitutions._API_URL}'
        },
        baseAPIUrl: '${process.env._BASEAPIURL || data.substitutions._BASEAPIURL}'
    };`;

    const firebasercFile = `
    {
       "projects": {
         "default": "${process.env._PROJECT || data.substitutions._PROJECT}"
       }
    }`;

    fs.writeFile(`${envPath}`, envConfigFile, async (err) => {
        if (err) {
           throw console.error(err);
        } else {
           console.log(`${envPath} is written`);
        }
    });

    fs.writeFile(`${firebaserc}`, firebasercFile, (err) => {
        if (err) {
            throw console.error(err);
        } else {
            console.log(`${firebaserc} is written`);
        }
    });

} catch (e) {
    console.log(e);
}
