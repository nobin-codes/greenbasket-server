# GreenBasket Server

GreenBasket is a smart grocery marketplace and delivery platform. This repository contains its backend API.

## Features

- REST API built with Express and TypeScript
- MongoDB database
- Better Auth authentication
- Role-based access for customers, managers, and admins
- Product, category, store, and order management
- SSLCommerz payment integration
- Payment and transaction tracking
- Gemini-powered AI Grocery Assistant
- AI chat rate limiting
- Request validation and error handling

## Tech Stack

- Node.js
- Express.js
- TypeScript
- MongoDB
- Mongoose
- Better Auth
- Zod
- Google Gemini API

## Getting Started

Install dependencies:

```bash
npm install
```

Create a `.env` file using `.env.example` as a reference and configure your environment variables.

Start development:

```bash
npm run dev
```

## Available Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start development server |
| `npm run build` | Compile TypeScript |
| `npm run start` | Start production server |
| `npm run typecheck` | Check TypeScript types |

## Environment Variables

See `.env.example` for the required configuration.

Never commit actual API keys, database credentials, authentication secrets, or payment credentials.

## Live API

https://greenbasket-server-pi.vercel.app/

## Client Repository

https://github.com/nobin-codes/greenbasket-client

## Server Repository

https://github.com/nobin-codes/greenbasket-server
