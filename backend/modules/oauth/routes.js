'use strict';

const express = require('express');
const { handleProtectedResource } = require('./protectedResource');
const { createEndpointsRouter, createMetadataRouter } = require('./server');

// Mounted at /oauth: tududi's own OAuth server for MCP clients; falls
// through when it is off.
const endpoints = createEndpointsRouter();

// Mounted at /.well-known: the RFC 8414 and RFC 9728 documents. When the
// built-in server is off, an outside identity provider (OIDC_ISSUER_URL)
// answers as the authorization server.
const metadata = express.Router();
metadata.use(createMetadataRouter());
metadata.get('/oauth-protected-resource', handleProtectedResource);

module.exports = { endpoints, metadata };
