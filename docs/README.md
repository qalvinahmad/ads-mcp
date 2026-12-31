# Ads MCP documentation

MCP server that lets an AI assistant read mobile ad revenue from Google AdMob and Huawei Petal Ads in one place. It has 11 read-only tools for accounts, apps, ad units, reports and a combined revenue overview.

## Contents

- [Try it](#try-it)
- [Features](#features)
- [Platforms and technology](#platforms-and-technology)
- [Source code](#source-code)

## Try it

- To install it yourself, follow the steps in the [README](../README.md).
- Watch the [promo video](../assets/demo.mp4).
- See the screenshots in the [README](../README.md).

## Features

- Combined revenue overview for AdMob and Petal Ads with totals and daily rows
- AdMob network and mediation reports with dimensions, metrics, filters and sorting
- Petal Ads reports by app, placement, country and ad type
- Lists AdMob accounts, apps and ad units
- Read-only: no tool changes an ad account
- Masks configured secrets and tokens in error messages
- Setup check that shows which network still needs credentials

## Platforms and technology

| | |
|---|---|
| Version | 1.0.0 |
| Category | Developer Tools |
| Platforms | macOS, Windows, Linux |
| Built with | TypeScript, Node.js, Model Context Protocol, Zod, google-auth-library |

## Source code

The source code is in this repository. [How it works](../README.md#how-it-works) explains the main steps.

Changes are listed in the [changelog](../CHANGELOG.md).
