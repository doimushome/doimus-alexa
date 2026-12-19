const http = require("http");
const crypto = require("crypto");

let savedApi = null;
let log = null;
let server = null;
let knownDevices = new Map();
let alexaUsername = null;
let bridgeId = null;

function genBridgeId() {
  return "001788" + crypto.randomBytes(3).toString("hex");
}

function deviceToHueLight(deviceId, device) {
  const state = device.state || {};
  const uniqueid = deviceId.replace(/[^a-f0-9]/g, "").slice(0, 16).padEnd(16, "0");

  return {
    state: {
      on: !!state.on,
      bri: state.brightness !== undefined ? Math.round(state.brightness/100*254) : 254,
      reachable: true,
    },
    type: "On/Off plug-in unit",
    name: device.name || deviceId,
    modelid: "LOM001",
    manufacturername: "Doimus",
    productname: "On/Off plug-in unit",
    uniqueid,
    swversion: "1.0",
  };
}

function buildLights() {
  const lights = {};
  let lightId = 1;
  for (const [deviceId, device] of knownDevices) {
    lights[lightId] = deviceToHueLight(deviceId, device);
    lightId++;
  }
  return lights;
}

function lightAt(id) {
  const entries = [...knownDevices.entries()];
  const idx = Number(id) - 1;
  return idx >= 0 && idx < entries.length ? entries[idx] : null;
}

function buildBridgeConfig() {
  const date = new Date().toISOString().split("T")[0];
  return {
    name: "Doimus Bridge",
    bridgeid: bridgeId,
    whitelist: {
      [alexaUsername || "doimus"]: {
        "last use date": date,
        "create date": date,
        name: "Doimus",
      },
    },
  };
}

// The Hue v1 state fields the bridge accepts: body field -> the Doimus state
// key it drives and the conversion into our own units. Only the fields Alexa
// asks back are echoed in the success reply.
const STATE_FIELDS = {
  on: { key: "on", toState: (v) => v },
  bri: { key: "brightness", toState: (v) => Math.round(v/254*100) },
};

function notFound(res, address) {
  res.status(404).json([{ error: { type: 3, address, description: "Not found" } }]);
}

function decodeSegment(raw) {
  try { return decodeURIComponent(raw); } catch { return raw; }
}

module.exports = {
  async start(config, api) {
    savedApi = api;
    log = (level, msg) => api.log(level, `[Alexa] ${msg}`);
    bridgeId = genBridgeId();
    alexaUsername = null;

    api.subscribeDeviceEvents();

    api.onDeviceEvent((event) => {
      knownDevices.set(event.deviceId, {
        name: event.name || event.deviceId,
        state: event.state || {},
      });
    });

    function handleRequest(req, res) {
      const method = req.method;
      const p = req.path;

      if (method === "GET" && p === "/description.xml") {
        const ip = req.socket.localAddress === "::1" ? "127.0.0.1" : req.socket.localAddress.replace(/^::ffff:/, "");
        res.type("application/xml").send(`<?xml version="1.0"?>
<root xmlns="urn:schemas-upnp-org:device-1-0">
  <specVersion><major>1</major><minor>0</minor></specVersion>
  <URLBase>http://${ip}:${config.httpPort || 80}/</URLBase>
  <device>
    <deviceType>urn:schemas-upnp-org:device:Basic:1</deviceType>
    <friendlyName>${config.bridgeName || "Doimus Bridge"}</friendlyName>
    <manufacturer>Doimus</manufacturer>
    <manufacturerURL>https://doimus.app</manufacturerURL>
    <modelDescription>Doimus Smart Home Bridge for Alexa</modelDescription>
    <modelName>Doimus Bridge</modelName>
    <modelNumber>BSB002</modelNumber>
    <modelURL>https://doimus.app</modelURL>
    <serialNumber>${bridgeId}</serialNumber>
    <UDN>uuid:${bridgeId}</UDN>
    <iconList>
      <icon>
        <mimetype>image/png</mimetype>
        <height>48</height>
        <width>48</width>
        <depth>24</depth>
        <url>https://doimus.app/favicon.png</url>
      </icon>
    </iconList>
  </device>
</root>`);
        return;
      }

      if (method === "POST" && p === "/api") {
        alexaUsername = crypto.randomBytes(8).toString("hex");
        res.json([{ success: { username: alexaUsername } }]);
        log("info", "Alexa discovered bridge");
        return;
      }

      const m = p.match(/^\/api\/([^/]+)(?:\/(.*))?$/);
      if (m) {
        const username = decodeSegment(m[1]);
        const rest = m[2] || "";

        if (method === "GET" && rest === "") {
          alexaUsername = username;
          const bridgeConfig = buildBridgeConfig();
          const lights = buildLights();
          log("info", `Alexa fetching config + ${Object.keys(lights).length} light(s)`);
          res.json({ config: bridgeConfig, lights });
          return;
        }

        if (method === "GET" && rest === "lights") {
          alexaUsername = username;
          res.json(buildLights());
          return;
        }

        let lm = rest.match(/^lights\/([^/]+)$/);
        if (method === "GET" && lm) {
          const id = decodeSegment(lm[1]);
          const entry = lightAt(id);
          if (!entry) {
            return notFound(res, req.path);
          }
          res.json(deviceToHueLight(entry[0], entry[1]));
          return;
        }

        let sm = rest.match(/^lights\/([^/]+)\/state$/);
        if (method === "PUT" && sm) {
          const id = decodeSegment(sm[1]);
          const entry = lightAt(id);
          if (!entry) {
            return notFound(res, req.path);
          }

          const [deviceId] = entry;
          const body = req.body || {};
          const success = {};

          for (const [field, spec] of Object.entries(STATE_FIELDS)) {
            if (body[field] === undefined) continue;
            api.updateDeviceState(deviceId, { [spec.key]: spec.toState(body[field]) });
            success[`/lights/${id}/state/${field}`] = body[field];
          }

          res.json([{ success }]);
          return;
        }
      }

      res.statusCode = 404;
      res.end();
    }

    server = http.createServer((req, res) => {
      res.status = function (code) { res.statusCode = code; return res; };
      res.json = function (data) {
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify(data));
        return res;
      };
      res.type = function (type) { res.setHeader("Content-Type", type); return res; };
      res.send = function (body) { res.end(body); return res; };

      const url = new URL(req.url, "http://localhost");
      req.path = url.pathname;

      let raw = "";
      req.setEncoding("utf8");
      req.on("data", (chunk) => { raw += chunk; });
      req.on("end", () => {
        if (raw) {
          try { req.body = JSON.parse(raw); } catch { req.body = raw; }
        } else {
          req.body = undefined;
        }
        handleRequest(req, res);
      });
      req.on("error", () => {
        res.statusCode = 400;
        res.end();
      });
    });

    const port = config.httpPort || 80;
    server.listen(port, () => {
      log("info", `Alexa bridge listening on port ${port}`);
    });
    server.on("error", (err) => {
      log("error", `HTTP server error: ${err.message}`);
    });

    log("info", "Alexa bridge started — use 'Discover Devices' in Alexa app");
  },

  stop() {
    if (server) {
      server.close();
      server = null;
    }
    knownDevices.clear();
    alexaUsername = null;
  },

  setConfig(cfg) {
    this.stop();
    this.start(cfg, savedApi);
  },
};
