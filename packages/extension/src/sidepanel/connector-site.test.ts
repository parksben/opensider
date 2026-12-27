import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  connectorSiteField,
  gitLabHostname,
  normalizeGitLabBaseUrl,
  normalizeMeegleHost,
} from "./connector-site.ts";

describe("connectorSiteField", () => {
  it("requires a site field for GitLab and Meegle only", () => {
    assert.equal(connectorSiteField("gitlab"), "baseUrl");
    assert.equal(connectorSiteField("meegle"), "host");
    assert.equal(connectorSiteField("github"), undefined);
    assert.equal(connectorSiteField("feishu"), undefined);
    assert.equal(connectorSiteField("figma"), undefined);
  });
});

describe("normalizeGitLabBaseUrl", () => {
  it("normalizes self-hosted and official GitLab sites", () => {
    assert.equal(normalizeGitLabBaseUrl("gitlab.example.com"), "https://gitlab.example.com");
    assert.equal(normalizeGitLabBaseUrl("  https://GitLab.Example.com/  "), "https://gitlab.example.com");
    assert.equal(normalizeGitLabBaseUrl("https://gitlab.example.com/group/"), "https://gitlab.example.com/group");
    assert.equal(normalizeGitLabBaseUrl("https://gitlab.com"), "https://gitlab.com");
  });

  it("rejects empty, invalid, credential-bearing, or non-http(s) values", () => {
    for (const raw of ["", "   ", "not a url", "ftp://gitlab.example.com", "https://user:pass@gitlab.example.com", "https://gitlab.example.com/?x=1"]) {
      assert.equal(normalizeGitLabBaseUrl(raw), undefined, raw);
    }
  });

  it("extracts the hostname for import commands", () => {
    assert.equal(gitLabHostname("gitlab.example.com:8443"), "gitlab.example.com:8443");
    assert.equal(gitLabHostname("https://gitlab.com/"), "gitlab.com");
  });
});

describe("normalizeMeegleHost", () => {
  it("accepts plain hosts and full site URLs", () => {
    assert.equal(normalizeMeegleHost("project.feishu.cn"), "project.feishu.cn");
    assert.equal(normalizeMeegleHost(" https://meegle.com/ "), "meegle.com");
    assert.equal(normalizeMeegleHost("https://meegle.example.com:8443"), "meegle.example.com:8443");
  });

  it("rejects paths, credentials, queries, and invalid values", () => {
    for (const raw of ["", "https://project.feishu.cn/path", "https://user@project.feishu.cn", "project.feishu.cn?x=1", "ftp://project.feishu.cn", "not a host"]) {
      assert.equal(normalizeMeegleHost(raw), undefined, raw);
    }
  });
});
