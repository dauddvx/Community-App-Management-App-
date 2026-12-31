import serverlessExpress from "@codegenie/serverless-express";
import type { APIGatewayProxyHandlerV2 } from "aws-lambda";
import { app } from "./app.js";

const expressHandler = serverlessExpress({ app });

export const handler: APIGatewayProxyHandlerV2 = (event, context, callback) => {
  context.callbackWaitsForEmptyEventLoop = false;
  return expressHandler(event, context, callback);
};
