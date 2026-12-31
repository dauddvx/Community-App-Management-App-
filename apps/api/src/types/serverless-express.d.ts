declare module "@codegenie/serverless-express" {
  import type {
    APIGatewayProxyEventV2,
    APIGatewayProxyResultV2,
    Callback,
    Context
  } from "aws-lambda";
  import type { Express } from "express";

  export default function serverlessExpress(options: { app: Express }): (
    event: APIGatewayProxyEventV2,
    context: Context,
    callback: Callback<APIGatewayProxyResultV2>
  ) => void | Promise<APIGatewayProxyResultV2>;
}
