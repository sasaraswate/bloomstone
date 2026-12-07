# Mock connector

**For development and tests only.** It is turned off in production (`CHANNEL_MOCK_ENABLED`
is refused there) and never talks to the network.

It implements every capability in the contract, so the framework can be exercised end to
end:

| Feature      | Behaviour                                                                                                                                                                                                                           |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| API key      | Any value starting with `mock_`. `mock_fail_auth` gets an auth error (not retried). `mock_flaky` fails the first try of each job and then succeeds. `mock_down` always fails temporarily, so the job ends up dead after its retries |
| Listings     | Three listings per connection: `MOCK-<first 8 characters of the connection id>-1` to `-3`                                                                                                                                           |
| Reservations | One confirmed 2-night stay per listing (7, 12 and 17 days from today) and one cancellation (listing 1, in 30 days)                                                                                                                  |
| Writes       | Availability, rates and restrictions are validated and kept in memory per API process, so they can be read back                                                                                                                     |
| Webhooks     | JSON body `{ id, type, reservation }`, where `type` is `reservation.created`, `.modified` or `.cancelled`. Header `X-Mock-Signature: sha256=<hex HMAC-SHA256 of the raw body>`, keyed with the connection's signing secret          |
| Messaging    | Accepts any non-empty message                                                                                                                                                                                                       |

Send a test webhook with the helper `signMockWebhook(body, secret)` (see
`test/channels/channels.test.ts`), or from a shell:

```bash
BODY='{"id":"evt_1","type":"reservation.created","reservation":{"externalId":"X1","listingExternalId":"MOCK-XXXXXXXX-1","checkIn":"2027-02-01","checkOut":"2027-02-03","adults":2,"guestName":"Test","total":"6000","currency":"INR"}}'
SIG="sha256=$(printf %s "$BODY" | openssl dgst -sha256 -hmac "$SECRET" | cut -d' ' -f2)"
curl -X POST "http://localhost:4000/api/v1/channels/webhooks/$ACCOUNT_ID" \
  -H 'Content-Type: application/json' -H "X-Mock-Signature: $SIG" --data "$BODY"
```
