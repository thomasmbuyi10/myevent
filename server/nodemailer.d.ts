declare module 'nodemailer' {
  type SmtpOptions = {
    host?: string;
    port?: number;
    secure?: boolean;
    auth?: { user: string; pass: string };
  };

  type Mail = {
    from: string;
    to: string;
    subject: string;
    text: string;
    html: string;
  };

  const nodemailer: {
    createTransport(options: SmtpOptions): {
      sendMail(mail: Mail): Promise<unknown>;
    };
  };

  export default nodemailer;
}
