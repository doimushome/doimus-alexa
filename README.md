# doimus-alexa

Expose Doimus devices to Amazon Alexa via an emulated Philips Hue bridge.

## Setup

1. Install via hub: `POST /api/v1/plugins/install` with `"package": "doimushome/doimus-alexa", "source": "github", "native": true`
2. In the Alexa app: Devices → Add → Discover.

## Config

| Field | Type | Description |
|---|---|---|
| `httpPort` | int | HTTP server port (default: 80, use 80 for best discovery) |
| `bridgeName` | string | Bridge name shown in Alexa app |

## Devices

Switches appear as On/Off lights; lights as Dimmable/Color lights.

Based on [homebridge-alexa](https://github.com/NorthernMan54/homebridge-alexa) (Apache-2.0) v1 emulated Hue approach.

## License

Released under the [Apache License 2.0](LICENSE.md).
The Doimus name and logo are trademarks and are not licensed under this license.
