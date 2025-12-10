import crypto from "crypto";
import { client } from "@devrev/typescript-sdk";

// -------------------------------------
// GOOGLE CONSTANTS
// -------------------------------------
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_SHEETS_SCOPE = "https://www.googleapis.com/auth/spreadsheets";

// -------------------------------------
// Base64URL HELPER
// -------------------------------------
function base64Url(input: Buffer | string): string {
  const b = Buffer.isBuffer(input) ? input : Buffer.from(input);
  return b
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

// -------------------------------------
// CREATE GOOGLE SERVICE ACCOUNT JWT
// -------------------------------------
function createJWT(email: string, privateKey: string): string {
  
  const header = {
    alg: "RS256",
    typ: "JWT",
  };

  const iat = Math.floor(Date.now() / 1000);
  const exp = iat + 3600; // 1 hour
  const payload = {
    iss: email,
    scope: GOOGLE_SHEETS_SCOPE,
    aud: GOOGLE_TOKEN_URL,
    iat,
    exp
  };

  const encodedHeader = base64Url(JSON.stringify(header));
  const encodedPayload = base64Url(JSON.stringify(payload));
  const toSign = `${encodedHeader}.${encodedPayload}`;

  const signer = crypto.createSign("RSA-SHA256");
  signer.update(toSign);
  signer.end();
  const signature = signer.sign(privateKey);
  const encodedSignature = base64Url(signature);

  return `${toSign}.${encodedSignature}`;
}

// -------------------------------------
// GET GOOGLE ACCESS TOKEN USING JWT
// -------------------------------------
async function getGoogleAccessToken(
  email: string,
  privateKey: string
): Promise<string> {
  const jwt = createJWT(email, privateKey);

  const params = new URLSearchParams();
  params.set("grant_type", "urn:ietf:params:oauth:grant-type:jwt-bearer");
  params.set("assertion", jwt);

  const resp = await fetch(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: params.toString(),
  });

  if (!resp.ok) {
    const body = await resp.text();
    throw new Error(`Google Token Error: ${resp.status} - ${body}`);
  }

  const json = await resp.json();
  return json.access_token;
}

// -------------------------------------
// APPEND ROW TO GOOGLE SHEET
// -------------------------------------
async function appendRow(params: {
  accessToken: string;
  spreadsheetId: string;
  sheetName: string;
  values: any[];
}) {
  const { accessToken, spreadsheetId, sheetName, values } = params;

  const url = `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${encodeURIComponent(sheetName)}:append?valueInputOption=USER_ENTERED`;

  const resp = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      "values": [values],
      "majorDimension": "ROWS",
    }),
  });

  if (!resp.ok) {
    const body = await resp.text();
    throw new Error(`Google Sheets Append Error: ${resp.status} - ${body}`);
  }
}

// -------------------------------------
// MAIN EVENT HANDLER
// -------------------------------------
export const handleEvent = async (event: any) => {
  try {
    // 1. DevRev Auth
     const devrevPAT = event.context.secrets.service_account_token;
  const API_BASE = event.execution_metadata.devrev_endpoint;
  const devrevSDK = client.setup({
    endpoint: API_BASE,
    token: devrevPAT,
  })

    //2. Read config from manifest.yaml
    const pvtKey = event.input_data.keyrings.google_sa_private_key;
    const inputs = event.input_data.global_values;
    const saEmail = inputs['google_sa_email'];
    const spreadsheetId = inputs['spreadsheet_id'];
    const sheetName = inputs['sheet_name'];

    if (!saEmail || !pvtKey) throw new Error("Missing service account fields");
    if (!spreadsheetId || !sheetName) throw new Error("Missing spreadsheet fields");

    // Fix escaped newline characters
    const privateKey = pvtKey.replace(/\\n/g, "\n");
    //const privateKey = pvtKey;

    // 3. Extract ticket/work details
    const work = event.payload.work_created.work;

    if(work.type == "ticket") {
      const row = [
      work.id,
      work.display_id,
      work.title,
      work.owned_by[0].display_name,
      work.severity,
      work.type
    ];

    // 4. Authenticate with Google
    const token = await getGoogleAccessToken(saEmail, privateKey);

    // 5. Append to Sheet
    await appendRow({
      accessToken: token,
      spreadsheetId,
      sheetName,
      values: row,
    });

    console.log(`Successfully added ${work.display_id} to Google Sheet`);
    }

  } catch (err: any) {
    console.error("Snap-in Error:", err.message);
    throw err;
  }
};

// -------------------------------------
// MULTI-EVENT RUNNER (DevRev Requirement)
// -------------------------------------
export const run = async (events: any[]) => {
  for (const event of events) {
    await handleEvent(event);
  }
};

export default run;