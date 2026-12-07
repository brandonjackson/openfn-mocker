import type { SystemGuide } from '../types.js';

/**
 * Sandbox guide for the mpesa system. Every example targets a real Daraja path so
 * the OpenFn mpesa adaptor reaches it unchanged; the OAuth token step and the
 * async ack envelopes match the live API.
 */
export const guide: SystemGuide = {
  title: 'Safaricom M-Pesa (Daraja)',
  docs: 'https://docs.openfn.org/adaptors/packages/mpesa-docs',
  blurb:
    'Mobile-money payments over Safaricom\'s Daraja API. OAuth client-credentials: the adaptor Basic-auths GET /oauth/v1/generate for a Bearer token, then POSTs under /mpesa/*. Daraja is async — calls return a "ResponseCode: 0" acknowledgement and the real result is delivered to your CallBackURL/ResultURL later.',
  auth: 'OAuth (client credentials) → Bearer',
  examples: [
    {
      id: 'token',
      method: 'GET',
      path: '/oauth/v1/generate?grant_type=client_credentials',
      label: 'Mint an OAuth access token (Basic auth)',
    },
    {
      id: 'stkPush',
      method: 'POST',
      path: '/mpesa/stkpush/v1/processrequest',
      label: 'Initiate an STK (Lipa na M-Pesa) prompt',
      body: JSON.stringify(
        {
          Amount: 1,
          PartyA: 254708374149,
          PartyB: 600000,
          PhoneNumber: 254708374149,
          CallBackURL: '/callbacks/mpesa/stk',
          AccountReference: 'CompanyXLTD',
          TransactionDesc: 'Payment of X',
        },
        null,
        2
      ),
    },
    {
      id: 'checkStatus',
      method: 'POST',
      path: '/mpesa/transactionstatus/v1/query',
      label: 'Query a transaction status (async ack)',
      body: JSON.stringify(
        {
          Initiator: 'testapi',
          SecurityCredential: 'encrypted-credential',
          TransactionID: 'QGR7ABCD12',
          PartyA: 600000,
          IdentifierType: 4,
          ResultURL: '/callbacks/mpesa/status/result',
          QueueTimeOutURL: '/callbacks/mpesa/status/timeout',
          Remarks: 'status check',
          Occassion: 'null',
        },
        null,
        2
      ),
    },
    {
      id: 'registerUrl',
      method: 'POST',
      path: '/mpesa/c2b/v1/registerurl',
      label: 'Register C2B confirmation/validation URLs',
      body: JSON.stringify(
        {
          ShortCode: 600426,
          ResponseType: 'Completed',
          ConfirmationURL: '/callbacks/mpesa/c2b/confirmation',
          ValidationURL: '/callbacks/mpesa/c2b/validation',
        },
        null,
        2
      ),
    },
    {
      id: 'remitTax',
      method: 'POST',
      path: '/mpesa/b2b/v1/remittax',
      label: 'Remit tax to KRA (async ack)',
      body: JSON.stringify(
        {
          Initiator: 'testapi',
          SecurityCredential: 'encrypted-credential',
          Amount: 100,
          PartyA: 600000,
          AccountReference: '353353',
          Remarks: 'tax',
          QueueTimeOutURL: '/callbacks/mpesa/b2b/timeout',
          ResultURL: '/callbacks/mpesa/b2b/result',
        },
        null,
        2
      ),
    },
    {
      id: 'buyGoods',
      method: 'POST',
      path: '/mpesa/b2b/v1/paymentrequest',
      label: 'Business buy goods (async ack)',
      body: JSON.stringify(
        {
          Initiator: 'testapi',
          SecurityCredential: 'encrypted-credential',
          Amount: 100,
          PartyA: 600000,
          PartyB: 600000,
          AccountReference: '353353',
          Remarks: 'buy goods',
          QueueTimeOutURL: '/callbacks/mpesa/b2b/timeout',
          ResultURL: '/callbacks/mpesa/b2b/result',
        },
        null,
        2
      ),
    },
    {
      id: 'stkQuery',
      method: 'POST',
      path: '/mpesa/stkpushquery/v1/query',
      label: 'Query the outcome of an STK push',
      body: JSON.stringify(
        {
          "BusinessShortCode": 174379,
          "Password": "base64(shortcode+passkey+timestamp)",
          "Timestamp": "20260101090000",
          "CheckoutRequestID": "ws_CO_01012024090000000001"
        },
        null,
        2
      ),
    },
    {
      id: 'registerUrlV2',
      method: 'POST',
      path: '/mpesa/c2b/v2/registerurl',
      label: 'Register C2B URLs (v2)',
      body: JSON.stringify(
        {
          "ShortCode": "600000",
          "ResponseType": "Completed",
          "ConfirmationURL": "/callbacks/mpesa/c2b/confirmation",
          "ValidationURL": "/callbacks/mpesa/c2b/validation"
        },
        null,
        2
      ),
    },
    {
      id: 'c2bSimulate',
      method: 'POST',
      path: '/mpesa/c2b/v2/simulate',
      label: 'Simulate a customer paying a paybill (sandbox only)',
      body: JSON.stringify(
        {
          "ShortCode": 600000,
          "CommandID": "CustomerPayBillOnline",
          "Amount": 100,
          "Msisdn": 254708374149,
          "BillRefNumber": "INV-1044"
        },
        null,
        2
      ),
    },
    {
      id: 'b2c',
      method: 'POST',
      path: '/mpesa/b2c/v3/paymentrequest',
      label: 'Pay a customer (B2C, async ack)',
      body: JSON.stringify(
        {
          "OriginatorConversationID": "feb5e3f2-fbbc-4745-844c-ee37b546f627",
          "InitiatorName": "testapi",
          "SecurityCredential": "encrypted-credential",
          "CommandID": "BusinessPayment",
          "Amount": "500",
          "PartyA": "600000",
          "PartyB": "254708374149",
          "Remarks": "Community health worker stipend",
          "QueueTimeOutURL": "/callbacks/mpesa/b2c/timeout",
          "ResultURL": "/callbacks/mpesa/b2c/result",
          "Occassion": "November stipend"
        },
        null,
        2
      ),
    },
    {
      id: 'b2pochi',
      method: 'POST',
      path: '/mpesa/b2pochi/v1/paymentrequest',
      label: 'Pay a Pochi la Biashara wallet (async ack)',
      body: JSON.stringify(
        {
          "OriginatorConversationID": "5118-111210482-1",
          "InitiatorName": "testapi",
          "SecurityCredential": "encrypted-credential",
          "CommandID": "BusinessPayToPochi",
          "Amount": "150",
          "PartyA": "600000",
          "PartyB": "254708374149",
          "Remarks": "Supplies refund",
          "QueueTimeOutURL": "/callbacks/mpesa/b2pochi/timeout",
          "ResultURL": "/callbacks/mpesa/b2pochi/result",
          "Occassion": "refund"
        },
        null,
        2
      ),
    },
    {
      id: 'accountBalance',
      method: 'POST',
      path: '/mpesa/accountbalance/v1/query',
      label: "Query a shortcode's account balance (async ack)",
      body: JSON.stringify(
        {
          "Initiator": "testapi",
          "SecurityCredential": "encrypted-credential",
          "CommandID": "AccountBalance",
          "PartyA": 600000,
          "IdentifierType": "4",
          "Remarks": "daily balance check",
          "QueueTimeOutURL": "/callbacks/mpesa/balance/timeout",
          "ResultURL": "/callbacks/mpesa/balance/result"
        },
        null,
        2
      ),
    },
    {
      id: 'reversal',
      method: 'POST',
      path: '/mpesa/reversal/v1/request',
      label: 'Reverse a C2B payment (async ack)',
      body: JSON.stringify(
        {
          "Initiator": "testapi",
          "SecurityCredential": "encrypted-credential",
          "CommandID": "TransactionReversal",
          "TransactionID": "QGR7EFGH34",
          "Amount": "250",
          "ReceiverParty": "600000",
          "RecieverIdentifierType": "11",
          "ResultURL": "/callbacks/mpesa/reversal/result",
          "QueueTimeOutURL": "/callbacks/mpesa/reversal/timeout",
          "Remarks": "duplicate payment",
          "Occasion": "INV-1043"
        },
        null,
        2
      ),
    },
    {
      id: 'dynamicQr',
      method: 'POST',
      path: '/mpesa/qrcode/v1/generate',
      label: 'Generate a dynamic QR code for a till',
      body: JSON.stringify(
        {
          "MerchantName": "OpenFn Clinic",
          "RefNo": "INV-1045",
          "Amount": 300,
          "TrxCode": "BG",
          "CPI": "373132",
          "Size": "300"
        },
        null,
        2
      ),
    },
    {
      id: 'b2bExpress',
      method: 'POST',
      path: '/v1/ussdpush/get-msisdn',
      label: 'Push a USSD payment prompt to a merchant (B2B express checkout)',
      body: JSON.stringify(
        {
          "primaryShortCode": "000001",
          "receiverShortCode": "000002",
          "amount": "100",
          "paymentRef": "INV-1046",
          "callbackUrl": "/callbacks/mpesa/b2b-express",
          "partnerName": "OpenFn Clinic",
          "RequestRefID": "c2d4b6f8-1a3e-4c5d-9e7f-0a1b2c3d4e5f"
        },
        null,
        2
      ),
    },
    {
      id: 'pullRegister',
      method: 'POST',
      path: '/pulltransactions/v1/register',
      label: 'Register a shortcode for pull transactions',
      body: JSON.stringify(
        {
          "ShortCode": "600000",
          "RequestType": "Pull",
          "NominatedNumber": "0708374149",
          "CallBackURL": "/callbacks/mpesa/pull"
        },
        null,
        2
      ),
    },
    {
      id: 'pullQuery',
      method: 'POST',
      path: '/pulltransactions/v1/query',
      label: "Pull a shortcode's C2B transactions for a period",
      body: JSON.stringify(
        {
          "ShortCode": "600000",
          "StartDate": "2026-11-01 00:00:00",
          "EndDate": "2026-11-30 23:59:59",
          "OffSetValue": "0"
        },
        null,
        2
      ),
    },
    {
      id: 'orgInfo',
      method: 'POST',
      path: '/sfcverify/v1/query/info',
      label: 'Look up the organisation behind a shortcode (B2B Hakikisha)',
      body: JSON.stringify(
        {
          "IdentifierType": "4",
          "Identifier": "572572"
        },
        null,
        2
      ),
    },
    {
      id: 'ratiba',
      method: 'POST',
      path: '/standingorder/v1/createStandingOrderExternal',
      label: 'Create a monthly standing order (M-Pesa Ratiba)',
      body: JSON.stringify(
        {
          "StandingOrderName": "Clinic membership",
          "StartDate": "20260101",
          "EndDate": "20261231",
          "BusinessShortCode": "174379",
          "TransactionType": "Standing Order Customer Pay Bill",
          "ReceiverPartyIdentifierType": "4",
          "Amount": "500",
          "PartyA": "254708374149",
          "CallBackURL": "/callbacks/mpesa/ratiba",
          "AccountReference": "MEMBER-0042",
          "TransactionDesc": "Monthly membership",
          "Frequency": "4"
        },
        null,
        2
      ),
    },
  ],
};
