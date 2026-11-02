// Stands in for npm:jose in the ingest function's test: no GitHub token verifies,
// so callers go through the ingest-token path.
export const createRemoteJWKSet = () => () => null;
export const jwtVerify = async () => {
  throw new Error("not a GitHub token");
};
