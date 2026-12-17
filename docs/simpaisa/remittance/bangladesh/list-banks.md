# List Banks

Retrieve the list of banks available for Bangladesh remittance. Use the returned `bankCode` with [List Banks by Code](https://github.com/Omar-Asad/API-docs-New/blob/main/remittance-apis/bangladesh/list-banks-by-code.md) to resolve a usable `bankId`.

> **Applies to:** Bangladesh

***

## Endpoint

|             |                                       |
| ----------- | ------------------------------------- |
| **Method**  | `GET`                                 |
| **Path**    | `/remittance/{merchantId}/banks/list` |
| **Sandbox** | `https://sandbox.simpaisa.com`        |

***

## Headers

| Header         | Value                                              |
| -------------- | -------------------------------------------------- |
| `Accept`       | `text/plain, application/json, application/*+json` |
| `Content-Type` | `application/json`                                 |
| `mode`         | `remittance`                                       |
| `region`       | `BD`                                               |
| `version`      | `3.0`                                              |

***

## Request Parameters

| Parameter    | Required | Type | Length | Description                                      |
| ------------ | -------- | ---- | ------ | ------------------------------------------------ |
| `merchantId` | Yes      | Int  | 10     | The unique ID of a merchant provided by Simpaisa |

***

## Response Parameters

| Parameter  | Type   | Length | Description                                               |
| ---------- | ------ | ------ | --------------------------------------------------------- |
| `status`   | Int    | 4      | Status of the API call                                    |
| `message`  | String | 50     | Status message                                            |
| `bankList` | Array  | —      | List of available banks                                   |
| `bankName` | String | 30     | Name of the available bank                                |
| `bankCode` | Int    | 4      | Bank code for resolving bank IDs via `list-banks-by-code` |

***

## Sample

{% tabs %}
{% tab title="Request" %}

```bash
curl --location --request GET 'https://sandbox.simpaisa.com/remittance/{merchantId}/banks/list' \
  --header 'Content-Type: application/json'
```

{% endtab %}

{% tab title="Response" %}

```json
{
  "response": {
    "status": "0000",
    "message": "Success",
    "bankList": [
      {
        "bankName": "HBL",
        "bankCode": "0001"
      },
      {
        "bankName": "Telenor Microfinance Bank",
        "bankCode": "0002"
      }
    ]
  }
}
```

{% endtab %}
{% endtabs %}

***

For cross-region context, see [shared List Banks](https://github.com/Omar-Asad/API-docs-New/blob/main/remittance-apis/list-banks.md).
